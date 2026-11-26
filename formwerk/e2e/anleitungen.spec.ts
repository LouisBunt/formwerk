// „So geht's in Geführt“ wörtlich nachgespielt (src/befehle/anleitungen.ts): für jedes der 16 Werkzeuge stellt der Test die
// Ausgangslage her, die die Anleitung voraussetzt, und tut dann Schritt für Schritt genau das, was der Satz sagt – das
// Element anklicken, das der Schritt zeigt (erste sichtbare Auswahl aus `zeigt`), die Zahlen des Beispiels tippen, den
// genannten Knopf drücken (der Knopf muss so heißen, wie der Satz ihn nennt). Am Ende gilt die Erwartung des
// Skript-Beispiels, auf das die Anleitung verweist (Anzahl neuer, geänderter und entfernter Teile, Volumen, Hülle).
// Was ein Satz nur in Worten sagt (welche Fläche, welcher Punkt, wie die Auswahl entsteht), steht je Werkzeug in der
// kleinen Tabelle WORTE: Punkte als Anteile der Hülle eines Teils, damit sie mit dem Aufbau mitwandern.
// Außerdem prüft der Test die `warten`-Angaben (sie lesen die Mitmach-Übung): nach dem Schritt muss gelten, was dasteht.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { appStarten, fw, skizzenHuelle, type Sitzung } from "./app.ts";

// Die Einstellungen lesen localStorage schon beim Laden – ein Speicher statt der Node-Warnung; die Module danach laden
const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });
const { ANLEITUNGEN } = await import("../src/befehle/anleitungen.ts");
type Anleitung = (typeof ANLEITUNGEN)[number];
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const { SKRIPTE } = await import("../src/befehle/skript.ts");
const { STANDARD, tastenFuer } = await import("../src/befehle/tasten.ts");
katalogAnmelden();

type V3 = [number, number, number];
type Anteil = V3; // Anteile der Hülle eines Teils (0 = min, 1 = max) je Achse
type Obj = { id: string; art: string; handle: number | null; platzierung?: number[] };
type Szene = { objekte: Obj[]; auswahl: { objekte: string[]; teile: { objekt: string; art: string }[] }; befehl: string | null };

// Was die Sätze nur in Worten sagen. `aufbau`: welche Teile vorher da sind (aus dem Skript-Beispiel); `wahl`: wie die
// Auswahl entsteht, die `vorher` verlangt (Klicks auf Teil `teil` des Aufbaus, ⇧ = Umschalt gedrückt); `klicks`: die
// Klicks in die Ansicht, die ein Schritt „Klick auf den Boden / die Fläche / das Teil / die Seite“ verlangt, der Reihe nach.
type Klick = { teil?: number; p: Anteil; umschalt?: boolean } | { welt: V3 };
interface Worte {
  wahl?: { klicks: Klick[]; erwartet: "koerper" | "flaeche" | "kante" | "kurve" | "zwei"; modus?: "Flächen" | "Kanten" }; // modus: Knopf im Auswahl-Modus der Ansicht, den „vorher“ nennen muss
  klicks?: Klick[];
  drehen?: number; // Pixel, die der Satz mit der mittleren Maustaste nach rechts dreht
}
const OBEN: Anteil = [0.5, 0.5, 1];
const WORTE: Record<string, Worte> = {
  "koerper.quader": { klicks: [{ welt: [0, 0, 0] }] },
  "koerper.zylinder": { klicks: [{ welt: [0, 0, 0] }] },
  "kurven.rechteck": { klicks: [{ welt: [0, 0, 0] }] },
  "kurven.kreis": { klicks: [{ welt: [0, 0, 0] }] },
  "koerper.hochziehen": { wahl: { klicks: [{ welt: [20, 10, 0] }], erwartet: "kurve" } },
  "koerper.loch": { wahl: { klicks: [{ teil: 0, p: OBEN }], erwartet: "koerper" }, klicks: [{ teil: 0, p: OBEN }] },
  "transform.verschieben": { wahl: { klicks: [{ teil: 0, p: OBEN }], erwartet: "koerper" } },
  "transform.drehen": { wahl: { klicks: [{ teil: 0, p: OBEN }], erwartet: "koerper" } },
  "transform.skalieren": { wahl: { klicks: [{ teil: 0, p: OBEN }], erwartet: "koerper" } },
  "transform.spiegeln": { wahl: { klicks: [{ teil: 0, p: OBEN }], erwartet: "koerper" }, klicks: [{ teil: 0, p: [0, 0.5, 0.5] }], drehen: 300 },
  "bearbeiten.versatz": { wahl: { klicks: [{ teil: 0, p: OBEN }], erwartet: "flaeche", modus: "Flächen" } },
  "bearbeiten.rundung": { wahl: { klicks: [{ teil: 0, p: [0.5, 0, 1] }], erwartet: "kante", modus: "Kanten" } },
  "bearbeiten.fase": { wahl: { klicks: [{ teil: 0, p: [0.5, 0, 1] }], erwartet: "kante", modus: "Kanten" } },
  "koerper.vereinen": { wahl: { klicks: [{ teil: 0, p: [0.25, 0.5, 1] }, { teil: 1, p: [0.75, 0.5, 1], umschalt: true }], erwartet: "zwei" } },
  "koerper.abziehen": { wahl: { klicks: [{ teil: 0, p: [0.25, 0.5, 1] }, { teil: 1, p: [0.75, 0.5, 1], umschalt: true }], erwartet: "zwei" } },
  "datei.exportieren": {},
};

// Ausgangslage von Anleitungen, deren Skript-Beispiel keinen Aufbau kennt: der Quader des ersten Beispiels
const QUADER_AUFBAU = { id: "koerper.quader", antworten: ["@0,0,0", "40 20", "15"] };

test.setTimeout(150_000);
const OBERFLAECHE: Record<string, string> = {};
let s: Sitzung;
let ordner = "";
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const id = (t: string) => s.seite.getByTestId(t);
const ok = () => s.seite.locator(".befehlsleiste .ok");

async function starten() {
  ordner = mkdtempSync(join(tmpdir(), "formwerk-e2e-anleitungen-"));
  s = await appStarten({ ordner });
  // Fenstergröße beim ersten Start (1480 × 900), nicht die kleinste, die das Fenster zulässt
  await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1480, 900));
  await s.seite.waitForFunction(() => innerWidth >= 1480 && innerHeight >= 800);
  await ruhig();
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("gefuehrt"));
  await s.seite.locator('.app2[data-anordnung="gefuehrt"]').waitFor();
  await ruhig();
}
test.beforeAll(starten);
test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) await info.attach("ansicht", { body: await s.seite.screenshot(), contentType: "image/png" });
});
test.afterAll(async () => {
  await s?.beenden();
  if (ordner) rmSync(ordner, { recursive: true, force: true });
});

// ── Welt und Kern ─────────────────────────────────────────────────────────────────────────────────────────────────
interface Mass {
  volumen: number;
  min: V3;
  max: V3;
}
// Volumen und Hülle in Welt: Kern-Info mit der Platzierung des Teils (Spiegelung und Skalierung stecken darin)
async function vermessen(oid: string): Promise<Mass> {
  return s.seite.evaluate(async (oid) => {
    const o = (window.__fw!.szene() as { objekte: { id: string; handle: number; platzierung: number[] }[] }).objekte.find((x) => x.id === oid)!;
    const i = (await window.__fw!.kern!.anfrage("info", { handle: o.handle })) as { volumen: number; min: number[]; max: number[] };
    const m = o.platzierung;
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
    const ecken = [0, 1, 2, 3, 4, 5, 6, 7].map((j) => {
      const p = [j & 1 ? i.max[0] : i.min[0], j & 2 ? i.max[1] : i.min[1], j & 4 ? i.max[2] : i.min[2]];
      return [0, 1, 2].map((a) => m[a] * p[0] + m[4 + a] * p[1] + m[8 + a] * p[2] + m[12 + a]);
    });
    return { volumen: i.volumen * Math.abs(det), min: [0, 1, 2].map((a) => Math.min(...ecken.map((e) => e[a]))) as V3, max: [0, 1, 2].map((a) => Math.max(...ecken.map((e) => e[a]))) as V3 };
  }, oid);
}
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p);

// Klick in die Ansicht an einem Weltpunkt; der Punkt muss im Bild liegen und die Ansicht darf dort nicht verdeckt sein
async function klickAuf(p: V3, wie: string, umschalt = false) {
  const b = await bild(p);
  expect(b, `${wie}: Punkt ${p} liegt nicht im Bild`).not.toBeNull();
  const oben = await s.seite.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className?.toString() ?? "", b!);
  expect(oben, `${wie}: an Punkt ${p} (Bild ${b!.x | 0},${b!.y | 0}) liegt etwas über der Ansicht – Kamera ${JSON.stringify(await fw(s.seite, (f) => f.kamera()))}`).toContain("ansicht2-canvas");
  if (umschalt) await s.seite.keyboard.down("Shift");
  await s.seite.mouse.move(b!.x + 1, b!.y + 1);
  await s.seite.mouse.move(b!.x, b!.y);
  await s.seite.mouse.click(b!.x, b!.y);
  if (umschalt) await s.seite.keyboard.up("Shift");
}
// Ansicht drehen: mittlere Maustaste halten und nach rechts ziehen (so steht es in der Statuszeile von „Geführt“)
async function drehen(px: number) {
  const r = (await s.seite.locator(".ansicht2-canvas").boundingBox())!;
  const [x, y] = [r.x + r.width * 0.75, r.y + r.height * 0.8];
  await s.seite.mouse.move(x, y);
  await s.seite.mouse.down({ button: "middle" });
  for (let i = 1; i <= 10; i++) await s.seite.mouse.move(x + (px * i) / 10, y);
  await s.seite.mouse.up({ button: "middle" });
  await ruhig();
}
const anteilPunkt = (m: Mass, a: Anteil): V3 => [0, 1, 2].map((i) => m.min[i] + (m.max[i] - m.min[i]) * a[i]) as V3;

// ── Eingaben wie ein Mensch ──────────────────────────────────────────────────────────────────────────────────────
// Erste Sichtbare aus den Auswahlen (wie die Hervorhebung der Übung, ui/Einfuehrung.tsx tourZiel): Mittelpunkt und Text
async function ziel(zeigt: readonly string[]): Promise<{ x: number; y: number; text: string; auswahl: string } | null> {
  return s.seite.evaluate((zeigt) => {
    const imFenster = (r: DOMRect) => r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    for (const a of zeigt) {
      const da = [...document.querySelectorAll<HTMLElement>(a)].filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        return !el.checkVisibility || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      });
      const el = da.find((e) => imFenster(e.getBoundingClientRect()));
      if (el) {
        const r = el.getBoundingClientRect();
        const [l, o, re, u] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)]; // der sichtbare Teil
        return { x: (l + re) / 2, y: (o + u) / 2, text: (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/Enter$/, "").trim(), auswahl: a };
      }
    }
    return null;
  }, zeigt);
}

// Klick auf ein gezeigtes Element: dort muss wirklich dieses Element liegen (nichts verdeckt es)
async function klickElement(z: { x: number; y: number; auswahl: string }, wo: string) {
  const trifft = await s.seite.evaluate(({ x, y, auswahl }) => {
    const e = document.elementFromPoint(x, y);
    return e?.closest(auswahl) ? "" : (e?.outerHTML ?? `nichts bei ${x},${y} im Fenster ${innerWidth}x${innerHeight}`).slice(0, 160);
  }, z);
  expect(trifft, `${wo} – das gezeigte Element ist verdeckt`).toBe("");
  await s.seite.mouse.move(z.x, z.y);
  await s.seite.mouse.click(z.x, z.y);
}

// Ausgangslage: Teile des Skript-Beispiels in „Geführt“ anlegen – Ecke, Maße und Höhe als Zahlen getippt (so genau wie
// im Beispiel), jede Zahl mit „OK“ bestätigt
async function tippeZahl(t: string, bestaetigen: "enter" | "ok") {
  await s.seite.keyboard.type(t);
  if (bestaetigen === "enter") await s.seite.keyboard.press("Enter");
  else await ok().click();
}
async function aufbauen(aufbau: readonly { id: string; antworten: readonly unknown[] }[]) {
  for (const stufe of aufbau) {
    await id(stufe.id === "kurven.rechteck" ? `gf-${stufe.id}` : `fertig-${stufe.id}`).click();
    await expect.poll(async () => (await szene()).befehl).toBe(stufe.id);
    const [ecke, ...rest] = stufe.antworten as string[];
    const [x, y] = ecke.replace("@", "").split(",");
    await tippeZahl(`${x} ${y}`, "enter");
    for (const r of rest) {
      await expect(ok()).toBeVisible();
      await tippeZahl(r, "ok");
    }
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await ruhig();
  }
}

// Leere Szene für den nächsten Fall: alles wählen, löschen
async function leeren() {
  // Auswahl-Modus wie beim Start: ganze Teile
  await s.seite.locator('[aria-label="Auswahl-Modus"]').getByRole("button", { name: "Ganze Teile", exact: true }).click();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Control+a");
  await s.seite.keyboard.press("Delete");
  await ruhig();
  if ((await szene()).objekte.length) {
    await s.beenden();
    await starten();
  }
  await s.seite.keyboard.press("Home"); // Ansicht „Alles zeigen“: bei leerer Szene die Grundstellung
  await ruhig();
}

// ── Das Nachspielen ──────────────────────────────────────────────────────────────────────────────────────────────
const genannt = (t: string) => [...t.matchAll(/„([^“]+)“/g)].map((m) => m[1]);
const TASTE = (aktion: string) => tastenFuer(STANDARD, aktion, "befehl")[0];
const ohneTasten = (t: string) => t.replace(/\{([a-zA-Z0-9]+\.[a-zA-Z0-9.]+)\}/g, (_, a: string) => `«${a}»`);

async function stand(): Promise<Map<string, { handle: number | null; platzierung: string }>> {
  return new Map((await szene()).objekte.map((o) => [o.id, { handle: o.handle, platzierung: JSON.stringify(o.platzierung ?? null) }]));
}

async function waehlen(anl: Anleitung, w: NonNullable<Worte["wahl"]>, teile: string[]) {
  if (w.modus) {
    expect.soft(anl.vorher ?? "", `${anl.befehl}: „vorher“ sagt nicht, dass man oben links in der Ansicht auf „${w.modus}“ schaltet`).toContain(`„${w.modus}“`);
    await s.seite.locator('[aria-label="Auswahl-Modus"]').getByRole("button", { name: w.modus, exact: true }).click();
    await ruhig();
  }
  const masse = new Map<string, Mass>();
  for (const k of w.klicks) {
    if ("welt" in k) continue;
    const tid = teile[k.teil ?? 0];
    if (!masse.has(tid)) masse.set(tid, await vermessen(tid));
  }
  for (const k of w.klicks) {
    const p = "welt" in k ? k.welt : anteilPunkt(masse.get(teile[k.teil ?? 0])!, k.p);
    await klickAuf(p, "Auswahl vorher", "welt" in k ? false : !!k.umschalt);
    await ruhig();
  }
  const z = await szene();
  const a = z.auswahl;
  const bezeichnung = { koerper: `genau ein Teil (${JSON.stringify(a)})`, zwei: `genau zwei Teile (${JSON.stringify(a)})`, flaeche: `eine Fläche (${JSON.stringify(a)})`, kante: `eine Kante (${JSON.stringify(a)})`, kurve: `eine Kurve (${JSON.stringify(a)})` }[w.erwartet];
  const stimmt =
    w.erwartet === "koerper" ? a.objekte.length === 1 && a.teile.length === 0 && z.objekte.find((o) => o.id === a.objekte[0])?.art === "koerper"
    : w.erwartet === "zwei" ? a.objekte.length === 2 && a.teile.length === 0
    : w.erwartet === "flaeche" ? a.teile.length === 1 && a.teile[0].art === "flaeche"
    : w.erwartet === "kante" ? a.teile.length === 1 && a.teile[0].art === "kante"
    : a.objekte.length === 1 && z.objekte.find((o) => o.id === a.objekte[0])?.art !== "koerper";
  expect(stimmt, `Auswahl „vorher“ der Anleitung ergibt nicht ${bezeichnung}`).toBe(true);
}

// Ein Schritt: tut, was der Satz sagt; prüft vorher, dass das gezeigte Element da ist, und nachher die `warten`-Angabe
async function schritt(a: Anleitung, i: number, ctx: { zeilen: number; drehen?: number; tippen: string[]; klicks: Klick[]; teile: string[]; masse: Map<string, Mass> }) {
  const sch = a.schritte[i];
  const wo = `${a.befehl}, Schritt ${i + 1}: „${ohneTasten(sch.text)}“`;
  const text = sch.text;
  // Das gezeigte Element darf einen Augenblick brauchen (die Frage des Befehls kommt vom Kern), dann muss es da sein
  let z: Awaited<ReturnType<typeof ziel>> = null;
  if (sch.zeigt) {
    await expect.poll(async () => ((z = await ziel(sch.zeigt!)) ? "da" : "fehlt"), { message: `${wo} – nichts davon sichtbar: ${sch.zeigt.join(" | ")}` }).toBe("da");
  }

  const taste = /\{(befehl\.[a-zA-Z0-9]+)\}/.exec(text)?.[1];
  if (/^Klick unter „/.test(text) || /^Klick rechts unten auf „/.test(text)) {
    const name = genannt(text).at(-1)!;
    expect(z!.text.replace(/\s*[^\p{L}\p{N}]+$/u, ""), `${wo} – der Knopf heißt anders`).toBe(name);
    await klickElement(z!, wo);
  } else if (/^Klick in der Karte noch einmal auf „/.test(text)) {
    const name = genannt(text)[0];
    expect(z!.text, `${wo} – der Knopf heißt anders`).toContain(name);
    await klickElement(z!, wo);
  } else if (taste) {
    const t = TASTE(taste);
    expect(t, `${wo} – keine Taste belegt`).toBeTruthy();
    await s.seite.keyboard.press(t);
  } else if (/^Klick auf „Anwenden“/.test(text)) {
    expect(z!.text, `${wo} – der Knopf heißt anders`).toContain("Anwenden");
    await klickElement(z!, wo);
  } else if (/^Klick auf (den Boden|die Fläche|das Teil|die Seite)/.test(text)) {
    const k = ctx.klicks.shift();
    expect(k, `${wo} – in WORTE fehlt der Klick`).toBeTruthy();
    if (/Maustaste/.test(text)) await drehen(ctx.drehen ?? 0);
    const p = "welt" in k! ? k.welt : anteilPunkt(ctx.masse.get(ctx.teile[k!.teil ?? 0])!, k!.p);
    await klickAuf(p, wo);
  } else if (/^Tipp\b/.test(text)) {
    const zahl = ctx.tippen.shift();
    expect(zahl, `${wo} – das Beispiel hat keine Zahl mehr`).toBeDefined();
    expect(text, `${wo} – der Satz nennt eine andere Zahl als das Beispiel`).toContain(`„${zahl}“`);
    await s.seite.keyboard.type(zahl!);
    // Was im Feld steht, muss das Getippte sein (eine einzelne Zahl; mehrere Zahlen verteilen sich auf Felder)
    if (/^-?\d+(,\d+)?$/.test(zahl!)) {
      const feld = await s.seite.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value ?? null);
      expect.soft(feld, `${wo} – im Feld steht nicht, was getippt wurde`).toBe(zahl);
    }
    const knopf = /und klick auf „([^“]+)“/.exec(text)?.[1];
    if (knopf) {
      expect(z!.text, `${wo} – der Knopf heißt anders`).toContain(knopf);
      await klickElement(z!, wo);
    }
  } else if (/^Schau in die Liste „Deine Teile“/.test(text)) {
    // aus zwei Teilen ist eines geworden
    await expect(s.seite.locator('[data-testid="outliner"] [data-testid^="outliner-"]'), `${wo} – Zeilen der Liste`).toHaveCount(ctx.zeilen - 1);
  } else throw new Error(`${wo} – dieser Satz ist dem Test unbekannt`);

  // `warten`: nach dem Schritt gilt, was dasteht
  const w = sch.warten;
  if (w) {
    if (w.art === "laeuft") await expect.poll(async () => (await szene()).befehl, `${wo} – warten`).toBe(w.befehl);
    else if (w.art === "schritt") await expect(id("schritt"), `${wo} – warten`).toHaveText(new RegExp(`^Schritt ${w.nummer} von`));
    else if (w.art === "feld") await expect(s.seite.locator(".befehlsleiste"), `${wo} – warten`).toContainText(w.name);
    else if (w.art === "fertig") await expect.poll(async () => (await szene()).befehl, `${wo} – warten`).toBeNull();
    else if (w.art === "gespeichert") await expect(s.seite.locator(".meldung2"), `${wo} – warten`).toContainText("Gespeichert");
  }
}

async function nachspielen(a: Anleitung) {
  const bsp = a.beispiel;
  const hilfe = SKRIPTE[a.befehl];
  const skript = "skript" in bsp ? hilfe.beispiele[bsp.skript] : undefined;
  const worte = WORTE[a.befehl];
  expect(worte, `${a.befehl}: in WORTE fehlt der Eintrag`).toBeDefined();

  // Ausgangslage: Aufbau des Beispiels, bei Anleitungen ohne Skript-Beispiel (Speichern) ein Quader
  const aufbau = skript?.aufbau ?? (a.befehl === "datei.exportieren" ? [QUADER_AUFBAU] : []);
  await leeren();
  await aufbauen(aufbau);
  if (aufbau.length) {
    await s.seite.keyboard.press("Home"); // Teile ins Bild – die Klicks der Schritte treffen sie sicher
    await ruhig();
  }
  const teile = (await szene()).objekte.filter((o) => o.art === "koerper" || o.art === "kurve").map((o) => o.id);
  if (aufbau.length) await s.seite.locator(".ansicht2-canvas").hover();
  // Vorher: nichts gewählt, außer die Anleitung verlangt es – dann so, wie sie es sagt
  await s.seite.keyboard.press("Escape");
  await ruhig();
  if (worte.wahl) await waehlen(a, worte.wahl, teile);
  else if (aufbau.length && a.vorher) throw new Error(`${a.befehl}: „vorher“ ohne Wahl in WORTE`);
  const masse = new Map<string, Mass>();
  for (const t of teile) masse.set(t, await vermessen(t).catch(() => ({ volumen: 0, min: [0, 0, 0] as V3, max: [0, 0, 0] as V3 })));
  const vorher = await stand();

  const zeilen = await s.seite.locator('[data-testid="outliner"] [data-testid^="outliner-"]').count();
  const ctx = { zeilen, drehen: worte.drehen, tippen: [...bsp.tippen], klicks: [...(worte.klicks ?? [])], teile, masse };
  for (let i = 0; i < a.schritte.length; i++) await schritt(a, i, ctx);
  expect(ctx.tippen, `${a.befehl}: Zahlen des Beispiels, die kein Schritt tippt`).toEqual([]);
  expect(ctx.klicks, `${a.befehl}: Klicks in WORTE, die kein Schritt verlangt`).toEqual([]);
  await expect.poll(async () => (await szene()).befehl, `${a.befehl}: der Befehl läuft nach dem letzten Schritt noch`).toBeNull();
  await ruhig();

  // Ergebnis gegen die Erwartung des Skript-Beispiels
  if (skript?.erwartet) {
    const e = skript.erwartet;
    const nachher = await stand();
    const neu = [...nachher.keys()].filter((k) => !vorher.has(k));
    const entfernt = [...vorher.keys()].filter((k) => !nachher.has(k));
    const geaendert = [...nachher.keys()].filter((k) => vorher.has(k) && JSON.stringify(vorher.get(k)) !== JSON.stringify(nachher.get(k)));
    const z = await szene();
    const art = (k: string) => z.objekte.find((o) => o.id === k)?.art;
    const bericht = `neu ${JSON.stringify(neu)}, geändert ${JSON.stringify(geaendert)}, entfernt ${JSON.stringify(entfernt)}`;
    if (e.neu !== undefined) expect(neu.length, `${a.befehl}: neue Teile – ${bericht}`).toBe(e.neu);
    if (e.geaendert !== undefined) expect(geaendert.length, `${a.befehl}: geänderte Teile – ${bericht}`).toBe(e.geaendert);
    if (e.entfernt !== undefined) expect(entfernt.length, `${a.befehl}: entfernte Teile – ${bericht}`).toBe(e.entfernt);
    const betroffen = [...neu, ...geaendert].filter((k) => art(k) === "koerper");
    const flach = [...neu, ...geaendert].filter((k) => art(k) === "skizze");
    if (e.regionen !== undefined) expect(((await szene()) as unknown as { regionen: unknown[] }).regionen.length, `${a.befehl}: Regionen`).toBe(e.regionen);
    if (e.volumen !== undefined) {
      let v = 0;
      for (const k of betroffen) v += (await vermessen(k)).volumen;
      expect(Math.abs(v - e.volumen), `${a.befehl}: Volumen ${v}, erwartet ${e.volumen}`).toBeLessThanOrEqual(Math.max(1e-6, e.volumen * 1e-4));
    }
    if (e.min || e.max) {
      const alle = await Promise.all(betroffen.map((k) => vermessen(k)));
      for (const k of flach) alle.push({ volumen: 0, ...skizzenHuelle(z.objekte.find((o) => o.id === k) as never) });
      const min = [0, 1, 2].map((i) => Math.min(...alle.map((m) => m.min[i])));
      const max = [0, 1, 2].map((i) => Math.max(...alle.map((m) => m.max[i])));
      if (e.min) for (const i of [0, 1, 2]) expect(Math.abs(min[i] - e.min[i]), `${a.befehl}: min ${min}, erwartet ${e.min}`).toBeLessThanOrEqual(0.01);
      if (e.max) for (const i of [0, 1, 2]) expect(Math.abs(max[i] - e.max[i]), `${a.befehl}: max ${max}, erwartet ${e.max}`).toBeLessThanOrEqual(0.01);
    }
  }
}

for (const a of ANLEITUNGEN) {
  test(`${a.befehl}: „So geht's in Geführt“ Schritt für Schritt`, async () => {
    // Fehler der Oberfläche (die Anleitung beschreibt, was sinnvoll wäre): der Test bleibt streng und ist als erwarteter
    // Fehlschlag markiert – wird die Oberfläche richtig, schlägt er „unerwartet grün“ an, und der Eintrag fällt weg
    if (OBERFLAECHE[a.befehl]) test.fail(true, OBERFLAECHE[a.befehl]);
    await nachspielen(a);
  });
}
