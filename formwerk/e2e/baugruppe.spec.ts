// Große Baugruppen in der echten App (1.1, Strang „baugruppe“): eine STEP-Platine mit 301 Körpern aus 3 Definitionen
// (Platte + 12 × Reihe mit je 15 Widerständen und 10 Kondensatoren) per Fern importieren → Namen, Gruppen, 3 gemeinsame
// Netze in der Ansicht; Größen-Culling (aus der Ferne ohne Netz bzw. ohne Kanten); „Hüllkörper zeigen“ über die
// Befehlssuche (Enter = Hüllquader, ein Schritt, Strg+Z), konvexe Hülle per Fern; Speichern ohne Slicer-Netz der
// Importe. Gemessen wird relativ (Dreiecke, Zeichenaufrufe, Bildzeit) – SwiftShader unter Last gibt keine echten fps.
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/baugruppe.spec.ts
import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { FernClient } from "../src/fern/client.ts";
import { baugruppeSchreiben, type Knoten } from "../scripts/step-baugruppe.ts";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung, c: FernClient, ordner: string;
type Obj = { id: string; art: string; name: string; handle: number | null };
type Baugruppe = { koerper: number; geteilteNetze: number; ohneNetz: number; ohneKanten: number; grob: number; huellen: { id: string; art: string; dreiecke: number }[] };
type Szene = { objekte: Obj[]; befehl: string | null; hinweis: string | null; ansicht: { baugruppe: Baugruppe } | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(120_000));
const baugruppe = async () => (await szene()).ansicht!.baugruppe;
const canvas = () => s.seite.locator(".ansicht2-canvas");
// Leistung nach ein paar Bildern (renderer.info des letzten Bilds, Bildzeit-Median)
async function messen() {
  await s.seite.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  return fw(s.seite, (f) => f.leistung());
}

test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "fw-baugruppe-e2e-"));
  const socket = join(ordner, "fern.sock"), alt = process.env.FORMWERK_FERN_SOCKET;
  process.env.FORMWERK_FERN_SOCKET = socket;
  try {
    s = await appStarten();
  } finally {
    if (alt === undefined) delete process.env.FORMWERK_FERN_SOCKET;
    else process.env.FORMWERK_FERN_SOCKET = alt;
  }
  await ruhig();
  c = await FernClient.verbinden({ socket, client: "baugruppe-e2e", cwd: ordner });
});
test.afterAll(async () => {
  c?.schliessen();
  await s?.beenden();
  if (ordner) rmSync(ordner, { recursive: true, force: true });
});

test("STEP-Platine mit 301 Körpern: Namen, 13 Gruppen, 3 gemeinsame Netze in der Ansicht", async () => {
  test.setTimeout(240_000);
  // Einzelteile im Kern der App als STEP
  const teile = await s.seite.evaluate(async () => {
    const k = window.__fw!.kern!;
    const step = async (def: Parameters<typeof k.anfrage<"primitiv">>[1]["def"]) => {
      const h = (await k.anfrage("primitiv", { def })).koerper;
      return new TextDecoder().decode((await k.anfrage("exportieren", { format: "step", handles: [h] })).daten);
    };
    return {
      Platte: await step({ art: "quader", ecke: [0, 0, 0], groesse: [100, 80, 1.6] }),
      R0805: await step({ art: "quader", ecke: [0, 0, 0], groesse: [2, 1.25, 0.6] }),
      C: await step({ art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 0.8, hoehe: 1.2 }),
    };
  });
  const reihe: Knoten = { name: "Reihe", kinder: [] };
  for (let i = 0; i < 15; i++) reihe.kinder.push({ teil: "R0805", ort: { p: [i * 3, 0, 0] } });
  for (let i = 0; i < 10; i++) reihe.kinder.push({ teil: "C", ort: { p: [i * 4.5 + 1, 4, 0] } });
  const platine: Knoten = { name: "Platine", kinder: [{ teil: "Platte", ort: { p: [0, 0, 0] } }] };
  for (let i = 0; i < 12; i++) platine.kinder.push({ teil: reihe, ort: { p: [5 + (i % 2) * 48, 5 + Math.floor(i / 2) * 12, 1.6] } });
  const pfad = join(ordner, "platine.step");
  writeFileSync(pfad, baugruppeSchreiben(teile, platine));
  const t0 = Date.now();
  const r = await c.aufruf("datei.importieren", { pfad });
  await ruhig();
  const importMs = Date.now() - t0;
  expect(r.koerper.length).toBe(301);
  const sz = await szene();
  const koerper = sz.objekte.filter((o) => o.art === "koerper");
  expect(koerper.length).toBe(301);
  expect(new Set(koerper.map((o) => o.handle)).size).toBe(3);
  expect(koerper.filter((o) => /^R0805 \d+$/.test(o.name)).length).toBe(180);
  expect(koerper.filter((o) => /^C \d+$/.test(o.name)).length).toBe(120);
  expect(koerper.some((o) => o.name === "Platte")).toBe(true);
  const b = await baugruppe();
  expect(b.koerper).toBe(301);
  expect(b.geteilteNetze).toBe(3);
  const gruppen = (await c.aufruf("szene.lesen", {})) as unknown as { gruppen?: { name: string }[] };
  if (gruppen.gruppen) expect(gruppen.gruppen.length).toBe(13);
  test.info().annotations.push({ type: "messung", description: `Import 301 Körper: ${importMs} ms` });
});

test("Größen-Culling: aus der Ferne zeichnen die kleinen Teile kein Netz, nah wieder alles", async () => {
  // Nach dem Import ist alles gewählt – das Culling gilt dann trotzdem (mehr als 100 gewählt); hier ohne Auswahl
  await c.aufruf("auswahl.setzen", { modus: "leeren" });
  await c.aufruf("ansicht.kamera", { ansicht: "iso", einpassen: true });
  await ruhig();
  const nah = await messen();
  const b0 = await baugruppe();
  // Weit weg (≈ 3 m): die SMD-Teile sind kleiner als ein Pixel – nur die Platte bleibt mit Netz
  await c.aufruf("ansicht.kamera", { position: [3000, -3900, 3000], ziel: [50, 40, 0] });
  await ruhig();
  const fern = await messen();
  const b1 = await baugruppe();
  expect(b1.ohneNetz).toBe(300);
  expect(b1.ohneKanten).toBeGreaterThanOrEqual(300);
  expect(fern.dreiecke).toBeLessThan(nah.dreiecke);
  expect(fern.zeichenaufrufe).toBeLessThan(nah.zeichenaufrufe);
  // Nah dran (eine Reihe füllt das Bild): alles mit Netz
  await c.aufruf("ansicht.kamera", { position: [27, -30, 30], ziel: [27, 8, 1.6] });
  await ruhig();
  const b2 = await baugruppe();
  expect(b2.ohneNetz).toBeLessThan(b1.ohneNetz);
  test.info().annotations.push({ type: "messung", description: `eingepasst: ${nah.dreiecke} Dreiecke, ${nah.zeichenaufrufe} Aufrufe, ohne Kanten ${b0.ohneKanten} · fern: ${fern.dreiecke} Dreiecke, ${fern.zeichenaufrufe} Aufrufe` });
});

test("Hüllkörper über die Suche: alles wählen, Enter = Hüllquader (12 Dreiecke je Teil), ein Schritt; konvex per Fern", async () => {
  await c.aufruf("ansicht.kamera", { ansicht: "iso", einpassen: true });
  await ruhig();
  const vorher = await messen();
  await c.aufruf("auswahl.setzen", { objekte: "alle" });
  // Auswahl wieder weg, damit Umriss/Tönung die Messung nicht verzerren – dann die Teile über die Suche
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("Hüllkörper");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("ansicht.huellkoerper");
  expect((await szene()).hinweis).toMatch(/301 Körper zeigen als – Enter: Hüllquader/);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  await ruhig();
  const b = await baugruppe();
  expect(b.huellen.length).toBe(301);
  expect(b.huellen.every((h) => h.art === "quader" && h.dreiecke === 12)).toBe(true);
  expect(b.geteilteNetze).toBe(3); // je Handle ein Hüllquader – wieder geteilt
  await c.aufruf("auswahl.setzen", { modus: "leeren" });
  await ruhig();
  const huelle = await messen();
  expect(huelle.dreiecke).toBeLessThan(vorher.dreiecke);
  test.info().annotations.push({ type: "messung", description: `normal: ${vorher.dreiecke} Dreiecke, ${vorher.bildMs.median.toFixed(1)} ms/Bild · Hüllquader: ${huelle.dreiecke} Dreiecke, ${huelle.bildMs.median.toFixed(1)} ms/Bild` });
  // Ein Schritt: das erste Strg+Z nimmt das Leeren der Auswahl zurück, das zweite die Hüllkörper
  await canvas().hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await baugruppe()).huellen.length).toBe(301);
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await baugruppe()).huellen.length).toBe(0);
  expect((await baugruppe()).geteilteNetze).toBe(3);
  // Konvexe Hülle per Fern (objekt.aendern darstellung) für die Kondensatoren
  const ids = (await szene()).objekte.filter((o) => /^C \d+$/.test(o.name)).map((o) => o.id);
  await c.aufruf("objekt.aendern", { ids, darstellung: "konvex" });
  await ruhig();
  const k = (await baugruppe()).huellen;
  expect(k.length).toBe(120);
  expect(k.every((h) => h.art === "konvex" && h.dreiecke >= 8)).toBe(true);
});

test("Speichern: Projekt ohne Slicer-Netz der Importe, ein Shape je Definition", async () => {
  const pfad = join(ordner, "platine.3mf");
  const t0 = Date.now();
  await c.aufruf("projekt.speichern", { pfad });
  const ms = Date.now() - t0;
  const teile = unzipSync(new Uint8Array(readFileSync(pfad)));
  expect((strFromU8(teile["3D/3dmodel.model"]).match(/<object /g) ?? []).length).toBe(0);
  expect(Object.keys(teile).filter((x) => x.startsWith("Formwerk/shapes/")).length).toBe(3);
  const p = JSON.parse(strFromU8(teile["Metadata/formwerk.json"])) as { objekte: { herkunft?: { datei: string; pfad?: string[] }; darstellung?: string }[] };
  expect(p.objekte.filter((o) => o.herkunft?.datei === "platine.step").length).toBe(301);
  expect(p.objekte.filter((o) => o.darstellung === "konvex").length).toBe(120);
  test.info().annotations.push({ type: "messung", description: `Speichern 301 Körper: ${ms} ms` });
});

// Bildzeit über n Bilder in der Seite (Abstand der requestAnimationFrame-Zeitstempel, Median) – relativ zu lesen
const bildzeit = (n = 40) =>
  s.seite.evaluate(
    (n) =>
      new Promise<number>((fertig) => {
        const t: number[] = [];
        const schritt = (z: number) => {
          t.push(z);
          if (t.length <= n) requestAnimationFrame(schritt);
          else {
            const d = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
            fertig(d[Math.floor(d.length / 2)]);
          }
        };
        requestAnimationFrame(schritt);
      }),
    n,
  );

test("300 Kugeln (3 Mio. Dreiecke fein): Importe gröber vernetzt, Hüllquader – Dreiecke und Bildzeit relativ", async () => {
  test.setTimeout(300_000);
  await c.aufruf("projekt.neu", { verwerfen: true });
  await ruhig();
  const { kugel, fein } = await s.seite.evaluate(async () => {
    const k = window.__fw!.kern!;
    const h = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 4 } })).koerper;
    const fein = (await k.anfrage("tessellieren", { handle: h, qualitaet: "anzeige" })).indizes.length / 3;
    return { kugel: new TextDecoder().decode((await k.anfrage("exportieren", { format: "step", handles: [h] })).daten), fein };
  });
  const feld: Knoten = { name: "Kugelfeld", kinder: [] };
  for (let i = 0; i < 300; i++) feld.kinder.push({ teil: "Kugel", ort: { p: [(i % 20) * 10, Math.floor(i / 20) * 10, 4] } });
  const pfad = join(ordner, "kugeln.step");
  writeFileSync(pfad, baugruppeSchreiben({ Kugel: kugel }, feld));
  await c.aufruf("datei.importieren", { pfad });
  await c.aufruf("auswahl.setzen", { modus: "leeren" });
  await c.aufruf("ansicht.kamera", { ansicht: "iso", einpassen: true });
  await ruhig();
  const b = await baugruppe();
  expect(b.koerper).toBe(300);
  expect(b.geteilteNetze).toBe(1);
  const normal = await messen();
  const msNormal = await bildzeit();
  // Unbearbeiteter Import: „vorschau“ statt „anzeige“ – weit unter den 300 × fein Dreiecken; eingepasst sind die Kugeln
  // klein genug für die grobe Stufe (Radius < 10 px)
  expect(normal.dreiecke).toBeLessThan(300 * fein * 0.5);
  const grob = (await baugruppe()).grob;
  await c.aufruf("auswahl.setzen", { objekte: "alle" });
  await c.aufruf("befehl.ausfuehren", { id: "ansicht.huellkoerper", antworten: ["quader"] });
  await c.aufruf("auswahl.setzen", { modus: "leeren" });
  await ruhig();
  const huelle = await messen();
  const msHuelle = await bildzeit();
  expect(huelle.dreiecke).toBeLessThan(normal.dreiecke);
  expect(huelle.dreiecke).toBeLessThan((300 * fein) / 50);
  // Nah dran (eine Kugel füllt das Bild): die Nachbarn zeichnen wieder fein
  await c.aufruf("auswahl.setzen", { objekte: "alle" });
  await c.aufruf("befehl.ausfuehren", { id: "ansicht.huellkoerper", antworten: ["normal"] });
  await c.aufruf("auswahl.setzen", { modus: "leeren" });
  await c.aufruf("ansicht.kamera", { position: [0, -20, 12], ziel: [0, 0, 4] });
  await ruhig();
  const nah = await messen();
  const nahGrob = (await baugruppe()).grob;
  expect(nahGrob).toBeLessThan(grob);
  test.info().annotations.push({ type: "messung", description: `fein wären ${300 * fein} Dreiecke · eingepasst ${normal.dreiecke} (${normal.zeichenaufrufe} Aufrufe, ${grob} grob), ${msNormal.toFixed(1)} ms/Bild (${(1000 / msNormal).toFixed(0)} fps) · Hüllquader ${huelle.dreiecke}, ${msHuelle.toFixed(1)} ms/Bild (${(1000 / msHuelle).toFixed(0)} fps) · nah ${nah.dreiecke} Dreiecke, ${nahGrob} grob` });
});

// Lebende WebGL-Puffer (createBuffer − deleteBuffer) – gezählt ab dem ersten Aufruf; nur Differenzen sind aussagekräftig
async function lebendePuffer(): Promise<number> {
  return s.seite.evaluate(() => {
    const w = window as unknown as { __puffer?: { neu: number; weg: number } };
    if (!w.__puffer) {
      const p = (w.__puffer = { neu: 0, weg: 0 });
      for (const P of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
        const neu = P.createBuffer, weg = P.deleteBuffer;
        P.createBuffer = function (this: WebGLRenderingContext) {
          p.neu++;
          return neu.call(this);
        } as typeof neu;
        P.deleteBuffer = function (this: WebGLRenderingContext, b: WebGLBuffer | null) {
          if (b) p.weg++;
          return weg.call(this, b);
        } as typeof weg;
      }
    }
    return w.__puffer.neu - w.__puffer.weg;
  });
}
// untätig und ein paar Bilder gezeichnet (der Friedhof der gemeinsamen Netze leert sich nach einem Bild)
const gezeichnet = async () => {
  await ruhig();
  await s.seite.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
};

test("GPU-Puffer: Rückgängig/Wiederholen gibt gemeinsame Netze frei – Kugel und 60 gleiche Kugeln (grob, ohne Netz, nah)", async () => {
  test.setTimeout(240_000);
  await c.aufruf("projekt.neu", { verwerfen: true });
  await gezeichnet();
  await lebendePuffer();
  // Eine Kugel: nach jedem Rückgängig gleich viele lebende Puffer (vorher je Zyklus +3: Punkte, Normalen, Index)
  await c.aufruf("befehl.ausfuehren", { id: "koerper.kugel", antworten: ["@0,0,0", "10"] });
  await gezeichnet();
  const reihe: number[] = [];
  for (let i = 0; i < 4; i++) {
    await c.aufruf("verlauf.rueckgaengig", {});
    await gezeichnet();
    reihe.push(await lebendePuffer());
    await c.aufruf("verlauf.wiederholen", {});
    await gezeichnet();
  }
  expect(reihe.every((x) => x === reihe[0]), `nach jedem Rückgängig: ${reihe.join(", ")}`).toBe(true);
  // 60 Instanzen einer Kugel (ein gemeinsames Netz für 60 Körper): eingepasst, aus der Ferne (grobe Stufe bzw. ohne
  // Netz – manche Körper nie fein gezeichnet), nah – dann Import zurück und wieder her
  await c.aufruf("verlauf.rueckgaengig", {});
  await gezeichnet();
  const kugel = await s.seite.evaluate(async () => {
    const k = window.__fw!.kern!;
    const h = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 4 } })).koerper;
    return new TextDecoder().decode((await k.anfrage("exportieren", { format: "step", handles: [h] })).daten);
  });
  const feld: Knoten = { name: "Kugelreihe", kinder: [] };
  for (let i = 0; i < 60; i++) feld.kinder.push({ teil: "Kugel", ort: { p: [(i % 10) * 10, Math.floor(i / 10) * 10, 4] } });
  const pfad = join(ordner, "kugelreihe.step");
  writeFileSync(pfad, baugruppeSchreiben({ Kugel: kugel }, feld));
  const vorImport = await lebendePuffer();
  const nachRueck: number[] = [];
  for (let i = 0; i < 3; i++) {
    if (i === 0) await c.aufruf("datei.importieren", { pfad });
    else await c.aufruf("verlauf.wiederholen", {});
    await c.aufruf("auswahl.setzen", { modus: "leeren" });
    await c.aufruf("ansicht.kamera", { ansicht: "iso", einpassen: true });
    await gezeichnet();
    expect((await baugruppe()).geteilteNetze).toBe(1);
    await c.aufruf("ansicht.kamera", { position: [2000, -2600, 2000], ziel: [45, 25, 0] });
    await gezeichnet();
    const fern = await baugruppe();
    expect(fern.ohneNetz + fern.grob).toBeGreaterThan(0);
    await c.aufruf("ansicht.kamera", { position: [0, -20, 12], ziel: [0, 0, 4] });
    await gezeichnet();
    // Rückgängig: erst das Leeren der Auswahl, dann der Import
    await c.aufruf("verlauf.rueckgaengig", { schritte: 2 });
    await gezeichnet();
    expect((await baugruppe()).koerper).toBe(0);
    nachRueck.push(await lebendePuffer());
  }
  expect(nachRueck.every((x) => x === nachRueck[0]), `nach jedem Rückgängig: ${nachRueck.join(", ")} (vor dem Import ${vorImport})`).toBe(true);
  expect(nachRueck[0]).toBeLessThanOrEqual(vorImport + 2);
  test.info().annotations.push({ type: "messung", description: `lebende Puffer: Kugel ${reihe.join(", ")} · Kugelreihe vor dem Import ${vorImport}, nach Rückgängig ${nachRueck.join(", ")}` });
});

// Vernetzungen des Kerns verzögern (wie bei einem großen Import, dessen Netze noch in der Schlange stehen) – nur in der
// Seite dieser Sitzung; null schaltet es ab
const vernetzungVerzoegern = (ms: number | null) =>
  s.seite.evaluate((ms) => {
    const k = window.__fw!.kern! as { anfrage: (...a: unknown[]) => Promise<unknown> } & { __roh?: (...a: unknown[]) => Promise<unknown> };
    if (!k.__roh) k.__roh = k.anfrage.bind(k);
    const roh = k.__roh;
    k.anfrage = ms === null ? roh : (art, ...rest) => (art === "tessellieren" ? new Promise((r) => setTimeout(r, ms)).then(() => roh(art, ...rest)) : roh(art, ...rest));
  }, ms);

test("Hüllkörper gleich nach dem Import (Netze noch in Arbeit): alle bleiben Hüllkörper, normal zurück ebenso", async () => {
  test.setTimeout(240_000);
  await c.aufruf("projekt.neu", { verwerfen: true });
  await ruhig();
  // 20 verschiedene Kugeln (20 Definitionen, 20 Vernetzungen)
  const N = 20;
  const teile = await s.seite.evaluate(async (N) => {
    const k = window.__fw!.kern!;
    const aus: Record<string, string> = {};
    for (let i = 0; i < N; i++) {
      const h = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 3 + i * 0.01 } })).koerper;
      aus[`Kugel${i}`] = new TextDecoder().decode((await k.anfrage("exportieren", { format: "step", handles: [h] })).daten);
    }
    return aus;
  }, N);
  const feld: Knoten = { name: "Feld", kinder: Object.keys(teile).map((t, i) => ({ teil: t, ort: { p: [(i % 10) * 12, Math.floor(i / 10) * 12, 4] as [number, number, number] } })) };
  const pfad = join(ordner, "feld.step");
  writeFileSync(pfad, baugruppeSchreiben(teile, feld));
  // Jede Vernetzung 6 s später – länger, als objekt.aendern hier braucht: die Hüllquader stehen vor den Netzen
  await vernetzungVerzoegern(6000);
  try {
    const r = await c.aufruf("datei.importieren", { pfad });
    expect(r.koerper.length).toBe(N);
    const ids = r.koerper.map((x: { id: string }) => x.id);
    // sofort, ohne auf die Ansicht zu warten (großer Import ist zäh → gleich „Hüllkörper zeigen“): die später fertigen
    // Netze dürfen die Hüllquader nicht ersetzen
    await c.aufruf("objekt.aendern", { ids, darstellung: "quader" });
    await gezeichnet();
    let b = await baugruppe();
    expect(b.koerper).toBe(N);
    expect(b.huellen.length).toBe(N);
    expect(b.huellen.every((h) => h.art === "quader" && h.dreiecke === 12)).toBe(true);
    // Zurück auf normal: jetzt zeichnet jeder Körper sein Netz (das übersprungene kommt nach)
    await c.aufruf("objekt.aendern", { ids, darstellung: null });
    await gezeichnet();
    b = await baugruppe();
    expect(b.koerper).toBe(N);
    expect(b.huellen.length).toBe(0);
  } finally {
    await vernetzungVerzoegern(null);
  }
});
