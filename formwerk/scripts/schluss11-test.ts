// Schluss-Review 1.1: Regressionstests für die Kreisläufe der Anzeigen (Info-Speicher nach Größe, Welt-Hüllen der
// Maß-Etiketten), die Gültigkeit je Handle für die Hinweise, Messungen per Fern im Panel „Messen“ und die Prüfung der
// Fähigkeit objekt.aendern.darstellung in Rezept-Schritten. Ein falscher Kern zählt die Anfragen – ohne OpenCascade.
import assert from "node:assert/strict";
import { kernSetzen } from "../src/app/zustand.ts";
import { INFO_BUDGET, infoGueltig, infoLeser, infoVon, infosHalten } from "../src/app/infos.ts";
import { auswahlHuelle, type MassTeil } from "../src/app/ui/masshuelle.ts";
import { paramsFuerApp } from "../src/fern/abgleich.ts";
import { FAEHIGKEITEN } from "../src/fern/protokoll.ts";
import { punktTeilMass } from "../src/werkzeuge/koerpermass.ts";
import { drehung, EINS, matMal, verschiebung } from "../src/werkzeuge/mathe.ts";

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => (await f(), n++, console.log(`✓ ${name}`));
const warten = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Info mit genau `gewicht` Einheiten (1 + Flächen + Kanten), Hülle 0…1
function info(gewicht: number, gueltig = true): any {
  const flaechen = Array.from({ length: gewicht - 1 }, (_, i) => ({ tag: 1000 + i, typ: "eben", flaeche: 1, mitte: [0, 0, 0] }));
  return { art: "koerper", gueltig, koerper: 1, volumen: 1, flaeche: 1, min: [0, 0, 0], max: [4, 2, 1], flaechen, kanten: [] };
}
const zaehler: Record<string, number> = {};
let infoGewicht = 10;
let naechsterHandle = 100_000;
kernSetzen({
  anfrage: (art: string, d: any) => {
    zaehler[art] = (zaehler[art] ?? 0) + 1;
    // Handle 999: ein Körper ohne brauchbare Hülle (leere Form)
    if (art === "info") return new Promise((r) => setTimeout(() => r(d.handle === 999 ? { ...info(3), min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] } : info(infoGewicht, d.handle % 2 === 0)), 2));
    if (art === "einbacken") return Promise.resolve({ handle: naechsterHandle++ });
    if (art === "freigeben") return Promise.resolve({});
    return Promise.reject(new Error(art));
  },
} as any);
const zuruecksetzen = () => Object.keys(zaehler).forEach((k) => delete zaehler[k]);

await test("Zwei Infos, die zusammen mehr als INFO_BUDGET wiegen: gehalten statt im Kreis neu geholt", async () => {
  zuruecksetzen();
  infoGewicht = Math.floor(INFO_BUDGET * 0.6);
  const halter = {};
  let renders = 0;
  let geplant = false;
  let letzte: unknown[] = [];
  const render = () => {
    geplant = false;
    renders++;
    const lies = infoLeser(halter, () => !geplant && ((geplant = true), setTimeout(render, 0)));
    letzte = [lies(1), lies(3)];
  };
  render();
  await warten(300);
  assert.equal(zaehler.info, 2, `info-Anfragen: ${zaehler.info}`);
  assert.ok(renders <= 3, `Renders: ${renders}`);
  assert.ok(letzte.every(Boolean), "beide Infos da");
  infosHalten(halter, []);
});

await test("Gültigkeit je Handle bleibt, auch wenn der Info-Speicher die Infos verdrängt (Hinweise aller Körper)", async () => {
  zuruecksetzen();
  infoGewicht = Math.floor(INFO_BUDGET / 9);
  const handles = Array.from({ length: 12 }, (_, i) => 200 + i);
  await Promise.all(handles.map((h) => infoVon(h)));
  assert.equal(zaehler.info, 12);
  // ohne neue Anfrage für alle 12 bekannt, auch die verdrängten
  for (const h of handles) assert.equal(infoGueltig(h), h % 2 === 0);
  assert.equal(zaehler.info, 12);
});

await test("Maß-Etiketten: 300 gedrehte Teile eines Handles – endlich viele Kern-Anfragen, dann eine Hülle", async () => {
  zuruecksetzen();
  infoGewicht = 10;
  const dreh = drehung([0, 0, 1], 30);
  const teile = Array.from(
    { length: 300 },
    (_, i) => ({ id: `t${i}`, name: `t${i}`, art: "koerper", handle: 7, platzierung: matMal(verschiebung([10 * (i % 20), 10 * Math.floor(i / 20), 0]), dreh), sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }) as unknown as MassTeil,
  );
  let ergebnis: unknown = null;
  let renders = 0;
  let geplant = false;
  const render = () => {
    geplant = false;
    renders++;
    ergebnis = auswahlHuelle(teile, () => !geplant && ((geplant = true), setTimeout(render, 0)));
  };
  render();
  await warten(1500);
  const vorher = { ...zaehler };
  await warten(500);
  assert.deepEqual(zaehler, vorher, "nach dem Einschwingen keine weiteren Anfragen");
  assert.ok(ergebnis, `Hülle da (Renders ${renders}, Anfragen ${JSON.stringify(zaehler)})`);
  assert.ok((zaehler.einbacken ?? 0) <= 300, `einbacken: ${zaehler.einbacken}`);
});

await test("Fähigkeit objekt.aendern.darstellung wird auch für rezept.aendern geprüft", () => {
  const alt = FAEHIGKEITEN.filter((f: string) => f !== "objekt.aendern.darstellung");
  const schritte = [{ befehl: "koerper.quader", antworten: ["@0,0,0", "10 10 10"] }, { objekt: { ids: ["a"], darstellung: "konvex" } }];
  for (const [m, p] of [
    ["stapel.ausfuehren", { schritte }],
    ["rezept.anlegen", { name: "x", schritte }],
    ["rezept.aendern", { id: "r", schritte }],
  ] as const) assert.equal(paramsFuerApp(m, p, alt).fehlt, "objekt.aendern.darstellung", m);
});

await test("Maß-Etiketten (API-Review): ein Körper ohne brauchbare Hülle – eine Anfrage, kein Zeichnen im Kreis", async () => {
  zuruecksetzen();
  infoGewicht = 10;
  const teil = { id: "leer", name: "leer", art: "koerper", handle: 999, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] } as unknown as MassTeil;
  let renders = 0;
  let geplant = false;
  const render = () => {
    geplant = false;
    renders++;
    return auswahlHuelle([teil], () => !geplant && ((geplant = true), setTimeout(render, 0)));
  };
  assert.equal(render(), null);
  await warten(300);
  assert.ok(renders <= 2, `Renders: ${renders}`);
  assert.equal(zaehler.info, 1);
});

await test("Punkt–Fläche bei ungleichmäßig skalierter Platzierung (GPT-Review): Normale mit der inversen Transponierten", () => {
  const w = Math.SQRT1_2;
  const i = { ...info(1), flaechen: [{ tag: 5, typ: "eben", flaeche: 1, mitte: [0, 0, 0], ebene: { normale: [w, w, 0] } }] };
  // lokale Ebene x + y = 0, in der Welt mit diag(2,1,1): x/2 + y = 0 – der Punkt (0,1,0) liegt 2/√5 davon weg
  const m = punktTeilMass(i as never, [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [0, 1, 0], 5 as never);
  assert.ok(Math.abs(m.wert - 2 / Math.sqrt(5)) < 1e-12, `Abstand ${m.wert}`);
  // starr gedreht bleibt alles beim Alten
  const d = matMal(verschiebung([3, 4, 5]), drehung([0, 0, 1], 90));
  // Normale (w,w,0) um Z um 90° gedreht → (−w,w,0); der Punkt liegt 2 mm entlang dieser Normale über der Ebene
  const p: [number, number, number] = [3 - 2 * w, 4 + 2 * w, 5];
  assert.ok(Math.abs(punktTeilMass(i as never, d, p, 5 as never).wert - 2) < 1e-12);
});

console.log(`\nAlle ${n} Schluss-Tests 1.1 bestanden.`);
process.exit(0);
