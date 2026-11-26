// Abnahme „kinderleicht“ in der echten App: frischer Nutzerordner, „Ich bin neu“, Quader 40 × 20 × 15, rundes Loch Ø 6,
// „Für den Slicer speichern“ – nur Klicks auf sichtbare Elemente und getippte Zahlen, kein Enter, keine andere Taste.
// Jeder Mausklick zählt (auch die auf die Ansicht: Boden und Oberseite); erwartet sind 10, höchstens 14 gelten.
// Geprüft wird das Ergebnis dreifach: der Körper in der Szene (Hülle, Volumen), die geschriebene 3MF-Datei (Einheit,
// ein Objekt, Volumen des Dreiecksnetzes) und der Text auf dem Bildschirm nach jedem Klick (kein Fachwort aus
// src/befehle/woerter.ts). Zweiter Fall: wer „Ich kenne CAD“ wählt, behält die Werkstatt mit der Leertaste.
// Gegenprobe: derselbe Weg mit einem überflüssigen Klick zählt 11.
// Die Anleitungen aller Werkzeuge prüfen scripts/anleitungen-test.ts und scripts/fern-befehle-test.ts, nicht dieser Test.
// Aufruf: nice -n 19 node node_modules/@playwright/test/cli.js test -c e2e/playwright.config.ts e2e/anfaenger.spec.ts
// (nach einer Änderung an src/ vorher bauen: node node_modules/vite/bin/vite.js build)
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { appStarten, fw, type Sitzung } from "./app.ts";
import { fachwoerterIn } from "../src/befehle/woerter.ts";

const SCHALTER = { FORMWERK_WILLKOMMEN: "1", FORMWERK_ERSTWAHL: "1" };
const MAX_KLICKS = 14;
const ERWARTET = 10;
type V3 = [number, number, number];
type Szene = { objekte: { id: string; art: string; handle: number | null }[]; auswahl: { objekte: string[] }; befehl: string | null };
type Fachfund = { schritt: string; wort: string; treffer: string; satz: string };

async function frisch(f: (s: Sitzung) => Promise<void>) {
  const d = mkdtempSync(join(tmpdir(), "formwerk-e2e-anfaenger-"));
  const nutzer = join(d, "nutzer");
  mkdirSync(nutzer);
  const s = await appStarten({ ordner: nutzer, env: SCHALTER });
  try {
    await f(s);
  } finally {
    await s.beenden();
    rmSync(d, { recursive: true, force: true });
  }
}

// Volumen und Welt-Hülle aus dem Kern der App (acht Ecken nach der Platzierung, wie e2e/loch.spec.ts)
async function vermessen(s: Sitzung, oid: string) {
  return s.seite.evaluate(async (oid) => {
    const o = (window.__fw!.szene() as { objekte: { id: string; handle: number; platzierung: number[] }[] }).objekte.find((x) => x.id === oid)!;
    const i = (await window.__fw!.kern!.anfrage("info", { handle: o.handle })) as { volumen: number; min: number[]; max: number[] };
    const m = o.platzierung;
    const ecken = [0, 1, 2, 3, 4, 5, 6, 7].map((j) => {
      const p = [j & 1 ? i.max[0] : i.min[0], j & 2 ? i.max[1] : i.min[1], j & 4 ? i.max[2] : i.min[2]];
      return [0, 1, 2].map((a) => m[a] * p[0] + m[4 + a] * p[1] + m[8 + a] * p[2] + m[12 + a]);
    });
    return { volumen: i.volumen, min: [0, 1, 2].map((a) => Math.min(...ecken.map((e) => e[a]))), max: [0, 1, 2].map((a) => Math.max(...ecken.map((e) => e[a]))) };
  }, oid);
}

// Volumen eines 3MF-Modells in mm³ (Summe der vorzeichenbehafteten Tetraeder, Windung nach außen) samt Einheit und Objektzahl
function lese3mf(datei: Uint8Array): { einheit: string | undefined; objekte: number; volumen: number } {
  const xml = strFromU8(unzipSync(datei)["3D/3dmodel.model"]);
  const netz = /<vertices>([\s\S]*?)<\/vertices><triangles>([\s\S]*?)<\/triangles>/.exec(xml);
  expect(netz, "ein Dreiecksnetz in der 3MF-Datei").not.toBeNull();
  const p = [...netz![1].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  let v = 0;
  for (const t of netz![2].matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)) {
    const [a, b, c] = [p[+t[1]], p[+t[2]], p[+t[3]]];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return { einheit: /<model[^>]*\sunit="([^"]+)"/.exec(xml)?.[1], objekte: [...xml.matchAll(/<object\s/g)].length, volumen: v };
}

// Pfad aus der Meldung „Gespeichert: …“ (sie verschwindet nach ein paar Sekunden – gleich danach lesen)
async function gespeichert(s: Sitzung, endung: string): Promise<string> {
  let pfad = "";
  await expect
    .poll(async () => {
      const t = (await s.seite.locator(".meldung2").textContent().catch(() => "")) ?? "";
      pfad = new RegExp(`Gespeichert: (.+?\\${endung})`).exec(t)?.[1] ?? "";
      return pfad;
    })
    .not.toBe("");
  return pfad;
}

// Der ganze Weg. `zusatz`: ein überflüssiger Klick (nur für die Gegenprobe des Zählers). `pruefen`: Szene, Datei und
// Fachwörter prüfen (aus: nur die Klicks zählen).
async function weg(s: Sitzung, opt: { zusatz?: boolean; pruefen?: boolean } = {}) {
  const pruefen = opt.pruefen !== false;
  let klicks = 0;
  const funde: Fachfund[] = [];
  const id = (t: string) => s.seite.getByTestId(t);
  const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
  const ruhig = () => fw(s.seite, (f) => f.untaetig());
  const uebung = (i: number) => expect(id("uebung")).toHaveAttribute("data-schritt", String(i));
  // Sichtbarer Text der ganzen Seite nach einem Klick: jedes Fachwort samt Satz merken
  const fachwoerter = async (schritt: string) => {
    if (!pruefen) return;
    await ruhig();
    const text = await s.seite.evaluate(() => document.body.innerText);
    for (const f of fachwoerterIn(text)) {
      const von = Math.max(text.lastIndexOf("\n", f.position), text.lastIndexOf(". ", f.position) + 1);
      const bis = text.slice(f.position).search(/\n|\. /);
      funde.push({ schritt, wort: f.wort, treffer: f.treffer, satz: text.slice(von, bis < 0 ? undefined : f.position + bis + 1).trim() });
    }
  };
  const klick = async (schritt: string, testid: string) => {
    klicks++;
    await id(testid).click();
    await fachwoerter(schritt);
  };
  const klickAuf = async (schritt: string, p: V3) => {
    const b = (await s.seite.evaluate((p) => window.__fw!.welt2bild(p), p)) as { x: number; y: number } | null;
    expect(b, `Punkt ${p} im Bild`).not.toBeNull();
    klicks++;
    await s.seite.mouse.click(b!.x, b!.y);
    await fachwoerter(schritt);
  };

  // 1 – „Ich bin neu“; dann warten, bis die Plugins geladen sind (sonst kann der nächste Klick verloren gehen)
  await klick("1 Ich bin neu", "willkommen-neu");
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
  await uebung(0);
  await s.seite.evaluate(() => window.__fwZelle!.gestartet());
  await ruhig();
  await fachwoerter("1 Ich bin neu (Plugins geladen)");
  if (opt.zusatz) {
    await klick("Zusatz Mehr", "fertige-mehr");
    await s.seite.keyboard.press("Escape"); // Esc nur in der Gegenprobe
    await expect(id("befehlssuche")).toHaveCount(0);
  }
  // 2 – Quader unter „Fertige Teile“
  await klick("2 Quader", "fertig-koerper.quader");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await uebung(1);
  // 3 – Boden, erste Ecke
  await klickAuf("3 Boden", [0, 0, 0]);
  await uebung(2);
  await s.seite.keyboard.type("40 20");
  // 4 – Anwenden (Breite und Tiefe)
  await klick("4 Anwenden (Breite, Tiefe)", "befehl-ok");
  await uebung(3);
  await s.seite.keyboard.type("15");
  // 5 – Anwenden (Höhe)
  await klick("5 Anwenden (Höhe)", "befehl-ok");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  await uebung(4);
  const koerper = (await szene()).objekte.filter((o) => o.art === "koerper");
  expect(koerper).toHaveLength(1);
  const quader = koerper[0].id;
  if (pruefen) await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([quader]);
  // 6 – „Rundes Loch bohren“
  await klick("6 Rundes Loch bohren", "gf-koerper.loch");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.loch");
  await expect(id("schritt")).toHaveText("Schritt 1 von 2");
  await uebung(5);
  // 7 – Oberseite
  await klickAuf("7 Oberseite", [20, 10, 15]);
  await expect(id("schritt")).toHaveText("Schritt 2 von 2");
  await expect(id("befehl-ok")).toContainText("Loch bohren");
  await uebung(6);
  await s.seite.keyboard.type("6");
  // 8 – Loch bohren
  await klick("8 Loch bohren", "befehl-ok");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  await uebung(7);
  await expect(id("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Loch Ø 6");
  // 9 – „Für den Slicer speichern“ (Knopf unten rechts)
  await klick("9 Für den Slicer speichern (Knopf)", "export-knopf");
  await expect(id("befehl-ok")).toContainText("Für den Slicer speichern");
  await uebung(8);
  // 10 – „Für den Slicer speichern“ (Karte)
  await klick("10 Für den Slicer speichern (Karte)", "befehl-ok");
  await expect(id("uebung-geschafft")).toBeVisible();
  const pfad = await gespeichert(s, ".3mf");

  let ergebnis: { szene?: Awaited<ReturnType<typeof vermessen>>; datei?: ReturnType<typeof lese3mf> } = {};
  if (pruefen) {
    // Ergebnis in der Szene: ein Körper 40 × 20 × 15 mit Loch Ø 6 durch die Höhe
    expect((await szene()).objekte.filter((o) => o.art === "koerper")).toHaveLength(1);
    const v = await vermessen(s, quader);
    ergebnis.szene = v;
    ergebnis.datei = lese3mf(new Uint8Array(readFileSync(pfad)));
  }
  return { klicks, funde, ergebnis };
}

test("Abnahme „kinderleicht“: frischer Start bis zur Box mit Loch für den Slicer in 10 Klicks – Szene, Datei und Texte stimmen", async () => {
  test.setTimeout(150_000);
  expect(fachwoerterIn("Die Extrusion macht ein Mesh").length, "die Fachwort-Prüfung findet etwas, wenn etwas da ist").toBeGreaterThan(0);
  await frisch(async (s) => {
    const r = await weg(s);
    // Klicks
    expect(r.klicks, "Mausklicks insgesamt").toBeLessThanOrEqual(MAX_KLICKS);
    expect(r.klicks, "Mausklicks insgesamt").toBe(ERWARTET);
    // Ergebnis in der Szene
    const v = r.ergebnis.szene!;
    for (const [i, soll] of [0, 0, 0].entries()) expect(v.min[i], `Hülle min ${i}`).toBeCloseTo(soll, 3);
    for (const [i, soll] of [40, 20, 15].entries()) expect(v.max[i], `Hülle max ${i}`).toBeCloseTo(soll, 3);
    expect(Math.abs(v.volumen - (12000 - Math.PI * 9 * 15))).toBeLessThan(0.1);
    // Ergebnis in der Datei: Millimeter, ein Objekt, Volumen des Netzes (der Kreis ist ein Vieleck, das Loch also etwas kleiner)
    const d = r.ergebnis.datei!;
    expect(d.einheit).toBe("millimeter");
    expect(d.objekte).toBe(1);
    expect(d.volumen).toBeGreaterThan(11575.0);
    expect(d.volumen).toBeLessThan(11580.0);
    // Kein Fachwort nach irgendeinem Klick – zuletzt geprüft, damit alles andere vorher schon bewiesen ist
    const meldung = r.funde.map((f) => `Klick ${f.schritt}: „${f.treffer}“ (${f.wort}) in „${f.satz}“`);
    expect(meldung, "Fachwörter auf dem Bildschirm:\n" + meldung.join("\n")).toEqual([]);
  });
});

test("Werkstatt-Schutz: „Ich kenne CAD“ behält die Werkstatt, die Leertaste öffnet die Suche, die Belegung bleibt", async () => {
  test.setTimeout(90_000);
  await frisch(async (s) => {
    const id = (t: string) => s.seite.getByTestId(t);
    await id("willkommen-cad").click();
    await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkstatt");
    await expect(id("uebung")).toHaveCount(0);
    await s.seite.evaluate(() => window.__fwZelle!.gestartet());
    await fw(s.seite, (f) => f.untaetig());
    await s.seite.mouse.move(700, 500);
    await s.seite.keyboard.press("Space");
    await expect(id("befehlssuche")).toBeVisible();
    await s.seite.keyboard.press("Escape");
    await expect(id("befehlssuche")).toHaveCount(0);
    // Einstellungen → Tastenkürzel: die Leertaste gehört weiter der Befehlssuche
    await s.seite.keyboard.press("Control+,");
    await expect(id("einstellungen")).toBeVisible();
    await id("einst-bereich-tasten").click();
    await expect(id("einst-taste-knopf-befehle.suchen")).toContainText("Leertaste");
    await s.seite.keyboard.press("Escape");
  });
});

test("Gegenprobe Zähler: derselbe Weg mit einem überflüssigen Klick („+ weitere“, dann Esc) zählt 11", async () => {
  test.setTimeout(120_000);
  await frisch(async (s) => {
    const r = await weg(s, { zusatz: true, pruefen: false });
    expect(r.klicks).toBe(ERWARTET + 1);
    expect(r.klicks).not.toBe(ERWARTET);
  });
});
