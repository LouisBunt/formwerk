// Netzkörper G11b (Plan „Ideen 1–10“ §11, F0-1) in der echten App: anlegen über die API (window.__fwNetz, wie es der
// Import F0-2 tut), zeichnen im Netz-Worker (ein Mesh, Kantenlinien), Hover/Auswahl/Umriss/Gizmo wie bei Körpern,
// Platzierung folgt, Duplizieren/Löschen/Rückgängig über Tasten, Netz-Boolean mit Reparatur-Angebot über die Suche,
// 1 Mio. Dreiecke laden und zeichnen (Zeiten protokolliert – SwiftShader ist kein Maßstab für Louis' PC).
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/netz.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";
import type { Kontext } from "../src/befehle/rahmen.ts";

let s: Sitzung;
type V3 = [number, number, number];
type NetzDiag = { id: string; dreiecke: number; kanten: number; matrix: number[] };
type Szene = {
  objekte: { id: string; art: string; name: string; platzierung: number[] }[];
  auswahl: { objekte: string[] };
  befehl: string | null;
  hinweis: string | null;
  ansicht: { hover: { objekt: string; art: string } | null; getoent: Record<string, string>; gizmo: boolean; umriss: { auswahl: number; hover: number }; netzkoerper?: NetzDiag[] } | null;
};
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const leinwand = () => s.seite.locator(".ansicht2-canvas");

// Würfel als Dreieckssuppe (wie STL), Kantenlänge a um die Mitte m
const WUERFEL = (m: V3, a: number, ohne = 0) => {
  const h = a / 2;
  const p = [[-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h], [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]].map((q) => [q[0] + m[0], q[1] + m[1], q[2] + m[2]]);
  const t = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return t.slice(0, 12 - ohne).flatMap((d) => d.flatMap((i) => p[i]));
};
const anlegen = (name: string, suppe: number[]) => s.seite.evaluate(([name, suppe]) => window.__fwNetz!.anlegen(name as string, new Float32Array(suppe as number[])), [name, suppe] as const);
const netzDiag = async () => (await szene()).ansicht?.netzkoerper ?? [];

// Befehl über die Suche starten; `id`: warten, bis er läuft (ohne: er ist sofort fertig)
async function befehlSuchen(text: string, id?: string) {
  await leinwand().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(text);
  await s.seite.keyboard.press("Enter");
  if (id) await expect.poll(async () => (await szene()).befehl).toBe(id);
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  await s.seite.evaluate(() => window.__fwNetz!.befehleAnmelden());
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Netzkörper: angelegt als „netz“, gezeichnet (12 Dreiecke, 12 Kantenlinien), Hover und Klick wie ein Körper (Ton, Umriss)", async () => {
  const id = await anlegen("Würfel", WUERFEL([0, 0, 10], 20));
  await ruhig();
  const z = await szene();
  expect(z.objekte.map((o) => [o.id, o.art, o.name])).toEqual([[id, "netz", "Würfel"]]);
  expect(await netzDiag()).toMatchObject([{ id, dreiecke: 12, kanten: 12 }]);
  // Hover über der Mitte, dann Klick: gewählt, getönt, Umriss, Gizmo
  await s.seite.evaluate(() => window.__fwNetz!.waehlen([]));
  await ruhig();
  const p = await bild([0, 0, 10]);
  await s.seite.mouse.move(p.x + 3, p.y + 3);
  await s.seite.mouse.move(p.x, p.y);
  await expect.poll(async () => (await szene()).ansicht?.hover?.objekt).toBe(id);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([id]);
  await expect.poll(async () => (await szene()).ansicht?.getoent[id]).toBe("auswahl");
  await expect.poll(async () => (await szene()).ansicht?.umriss.auswahl).toBe(1);
  await expect(s.seite.getByTestId("netz-groesse")).toHaveText("20 × 20 × 20 mm");
  await expect(s.seite.getByTestId("netz-dreiecke")).toHaveText("12");
  await expect(s.seite.getByTestId("netz-volumen")).toHaveText("8 cm³");
  await expect(s.seite.getByTestId("netz-zustand")).toContainText("dicht · 0 offene Kanten");
  await expect(s.seite.getByTestId("netz-reparieren")).toBeEnabled();
  await expect(s.seite.getByTestId("netz-schneiden")).toBeEnabled();
});

// Gizmo und Ziehen laufen über app/ansicht/ziehen.ts (bewegteIds/versetzt kennen bisher nur Körper und Kurven) –
test("Gizmo an gewähltem Netzkörper; Ziehen am Körper verschiebt ihn (ein Schritt), Rückgängig", async () => {
  const [w] = (await szene()).objekte;
  await s.seite.evaluate((id) => window.__fwNetz!.waehlen([id]), w.id);
  await expect.poll(async () => (await szene()).ansicht?.gizmo).toBe(true);
  const a = await bild([0, 0, 10]);
  const b = await bild([10, 0, 10]);
  await s.seite.mouse.move(a.x, a.y);
  await s.seite.mouse.down();
  for (let i = 1; i <= 8; i++) await s.seite.mouse.move(a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8);
  await s.seite.mouse.up();
  await ruhig();
  const m = (await szene()).objekte[0].platzierung;
  expect(Math.hypot(m[12], m[13], m[14] - 10)).toBeGreaterThan(1);
  expect((await netzDiag())[0].matrix).toEqual(m);
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await szene()).objekte[0].platzierung[12]).toBe(0);
});

test("Platzierung folgt (ohne neues Netz), Duplizieren (Umschalt+D), Löschen (Entf), Rückgängig/Wiederholen", async () => {
  const [w] = (await szene()).objekte;
  // Prüfbefehl: verschiebt die Auswahl um +30 in X über k.uebernehmen (wie jeder Befehl)
  await s.seite.evaluate(() => {
    window.__fwBefehlAnmelden!({
      id: "test.netzschieben", name: "Netz schieben (Probe)", symbol: "→", gruppe: "transform", typ: "werkzeug", kategorie: "bearbeiten", nichtInLeiste: true, suchbegriffe: ["netzschiebeprobe"], beschreibung: "Prüfbefehl der Netz-E2E",
      ausfuehren: async (k: Kontext) => {
        const z = k.zustand();
        const objekte = new Map(z.szene.objekte);
        for (const id of z.auswahl.objekte) {
          const o = objekte.get(id)!;
          const m = [...o.platzierung];
          m[12] += 30;
          objekte.set(id, { ...o, platzierung: m });
        }
        k.uebernehmen("Probe schieben", { ...z, szene: { ...z.szene, objekte } });
      },
    });
  });
  await befehlSuchen("netzschiebeprobe");
  await expect.poll(async () => (await szene()).objekte[0].platzierung[12]).toBe(30);
  await ruhig();
  expect((await netzDiag())[0].matrix[12]).toBe(30);

  await leinwand().hover();
  await s.seite.keyboard.press("Shift+D");
  await expect.poll(async () => (await szene()).objekte.length).toBe(2);
  // Mit beweglichen Netzen (ziehen.ts) folgt das Duplikat der Maus: Enter lässt es deckungsgleich liegen
  if ((await szene()).befehl === "bearbeiten.duplizieren") await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  await ruhig();
  let z = await szene();
  expect(z.objekte.filter((o) => o.art === "netz")).toHaveLength(2);
  await expect.poll(async () => (await netzDiag()).length).toBe(2);

  await leinwand().hover();
  await s.seite.keyboard.press("Delete");
  await ruhig();
  z = await szene();
  expect(z.objekte.map((o) => o.id)).toEqual([w.id]);
  expect((await netzDiag()).map((d) => d.id)).toEqual([w.id]);

  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await szene()).objekte).toHaveLength(2);
  await expect.poll(async () => (await netzDiag()).length).toBe(2);
  await s.seite.keyboard.press("Control+Shift+z");
  await ruhig();
  expect((await szene()).objekte).toHaveLength(1);
});

test("Netz-Boolean über die Suche: offenes Netz → Reparatur-Angebot (R) → repariert und vereint, Ergebnis dicht", async () => {
  const [w] = (await szene()).objekte; // Würfel 20 um (30, 0, 10)
  const offen = await anlegen("Deckel fehlt", WUERFEL([40, 0, 10], 20, 2));
  await ruhig();
  // Auswahl: Würfel, dann das offene Netz (Ziel zuerst)
  await s.seite.evaluate(([a, b]) => window.__fwNetz!.waehlen([a, b]), [w.id, offen]);
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([w.id, offen]);
  await befehlSuchen("Netz-Boolean", "netz.boolean");
  await s.seite.keyboard.press("v");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("„Deckel fehlt“ ist nicht geschlossen (4 offene Kanten)");
  await s.seite.keyboard.press("r");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  await ruhig();
  const z = await szene();
  expect(z.objekte.map((o) => o.id)).toEqual([w.id]);
  const p = await s.seite.evaluate((id) => window.__fwNetz!.pruefung(id), w.id);
  expect(p?.geschlossen).toBe(true);
  expect(p?.volumen).toBeCloseTo(8000 + 8000 - 4000, 3); // Würfel 20 überlappen sich um 10 in X
  // Rückgängig: erst der Boolean, dann die Reparatur
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await szene()).objekte).toHaveLength(2);
  expect((await s.seite.evaluate((id) => window.__fwNetz!.pruefung(id), offen))?.geschlossen).toBe(true);
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await s.seite.evaluate((id) => window.__fwNetz!.pruefung(id), offen))?.offeneKanten).toBe(4);
});

// F13 A8: Bohrung in einen Netzkörper – L, Klick oben mittig, Enter → Loch (M3 Durchgang Ø 3,6, Startwerte), dicht
test("Bohrung in Netzkörper: L, Klick oben mittig, Enter → V = 8 000 − 64,8π (rel. 2e-3), dicht, bleibt Netz", async () => {
  const id = await anlegen("Klotz", WUERFEL([0, 60, 10], 20));
  await ruhig();
  await s.seite.evaluate((x) => window.__fwNetz!.waehlen([x]), id);
  await leinwand().hover();
  await s.seite.keyboard.press("l");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.bohrung");
  const oben = await bild([0, 60, 20]);
  await s.seite.mouse.click(oben.x, oben.y);
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("weitere Stellen"); // ein Loch gesetzt
  await ruhig();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  await ruhig();
  const o = (await szene()).objekte.find((x) => x.id === id)!;
  expect(o.art).toBe("netz");
  const p = await s.seite.evaluate((x) => window.__fwNetz!.pruefung(x), id);
  expect(p?.geschlossen).toBe(true);
  expect(Math.abs(p!.volumen - (8000 - 64.8 * Math.PI)) / (8000 - 64.8 * Math.PI)).toBeLessThan(2e-3);
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await s.seite.evaluate((x) => window.__fwNetz!.pruefung(x), id))?.volumen).toBeCloseTo(8000, 3);
});

test("1 Mio. Dreiecke: anlegen und zeichnen im Worker (Zeiten protokolliert), Oberfläche bleibt bedienbar", async () => {
  test.setTimeout(180_000);
  const t = await s.seite.evaluate(async () => {
    // Kugel r 50 als Suppe, 1000 × 501 Bänder = 1 000 000 Dreiecke
    const r = 50, nu = 1000, nv = 501;
    const a = new Float32Array(9_000_000);
    let o = 0;
    const P = (i: number, j: number) => {
      const th = (Math.PI * j) / nv, ph = (2 * Math.PI * (i % nu)) / nu;
      return j === 0 ? [0, 0, r] : j === nv ? [0, 0, -r] : [r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), r * Math.cos(th)];
    };
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const A = P(i, j), B = P(i, j + 1), C = P(i + 1, j + 1), D = P(i + 1, j);
        if (j !== 0) for (const q of [A, B, D]) (a[o++] = q[0]), (a[o++] = q[1]), (a[o++] = q[2] + 60);
        if (j !== nv - 1) for (const q of [B, C, D]) (a[o++] = q[0]), (a[o++] = q[1]), (a[o++] = q[2] + 60);
      }
    const t0 = performance.now();
    const id = await window.__fwNetz!.anlegen("Kugel 1M", a);
    const t1 = performance.now();
    await window.__fw!.untaetig(120_000);
    return { id, anlegen: t1 - t0, zeichnen: performance.now() - t1 };
  });
  const d = (await netzDiag()).find((x) => x.id === t.id);
  expect(d?.dreiecke).toBe(1_000_000);
  expect(t.anlegen).toBeLessThan(3000); // Abnahme: 1 Mio. Dreiecke laden < 3 s (inkl. Kopie in den Worker und zurück)
  const bildMs = await fw(s.seite, (f) => f.leistung().bildMs);
  console.log(`    1 Mio. Dreiecke: anlegen ${t.anlegen.toFixed(0)} ms, zeichnen ${t.zeichnen.toFixed(0)} ms, Bildzeit (SwiftShader) ${JSON.stringify(bildMs)}`);
  // bedienbar: Suche öffnet und schließt
  await leinwand().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.press("Escape");
  expect((await szene()).befehl).toBe(null);
});
