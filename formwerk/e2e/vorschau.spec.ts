// Vorschau-Liste in der echten Ansicht: ein Prüfbefehl (nur Testmodus, angemeldet über
// window.__fwBefehlAnmelden) baut drei Vorschaukörper im Kern, belegt sie und setzt vorschauListe (Matrizen, Stile) und
// vorschauErsetztListe (zwei Originale) über window.__fwVorschau. Geprüft: 3 Vorschaukörper mit ihren Matrizen, 2
// Originale ausgeblendet, Bildzeit mit den drei Körpern (Zusatz < 4 ms; SwiftShader-Werte werden protokolliert), nach
// Esc ist die Liste leer, die Originale sind wieder da und der Kern hat alle Vorschau-Handles freigegeben.
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/vorschau.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";
import type { Kontext } from "../src/befehle/rahmen.ts";

let s: Sitzung;
type V3 = [number, number, number];
type Szene = {
  objekte: { id: string; art: string }[];
  befehl: string | null;
  ansicht?: { vorschau: { anzahl: number; matrizen: number[][]; stile: string[]; ausgeblendet: string[] } } | null;
};
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const handles = () => s.seite.evaluate(async () => (await window.__fw!.kern!.anfrage("status", {})).handles);
const verschiebung = (d: V3) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];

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

// Median der Bildzeit über die letzten Bilder (Ring von 240): gelesen wird erst, wenn der Ring nur noch Bilder enthält,
// die nach dem Aufruf gezeichnet wurden – Werte aus der Zeit davor (anderer Szenenstand) gehen nicht ein
const BILDER_IM_RING = 240;
async function bildMs() {
  await s.seite.evaluate(
    (n) =>
      new Promise<void>((fertig) => {
        let gezaehlt = 0;
        const bild = () => (++gezaehlt >= n ? fertig() : requestAnimationFrame(bild));
        requestAnimationFrame(bild);
      }),
    BILDER_IM_RING + 2,
  );
  return fw(s.seite, (f) => f.leistung().bildMs);
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("3 Vorschaukörper mit Matrizen, 2 Originale ausgeblendet; Zusatz-Bildzeit < 4 ms; nach Esc alle Handles frei", async () => {
  test.setTimeout(90_000);
  await quader(0, 0);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+0"); // nach dem ersten Körper steht die Kamera waagrecht
  await ruhig();
  await quader(40, 0);
  const [a, b] = (await szene()).objekte;
  await s.seite.keyboard.press("Escape");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Home");
  await ruhig();

  // Prüfbefehl: drei Quader im Kern (belegt), als Liste mit Matrix und Stil; zwei Originale ausgeblendet
  await s.seite.evaluate(() => {
    window.__fwBefehlAnmelden!({
      id: "test.vorschauliste",
      name: "Vorschau-Liste (Probe)",
      symbol: "▤",
      gruppe: "transform", typ: "werkzeug", kategorie: "bearbeiten",
      nichtInLeiste: true,
      suchbegriffe: ["vorschauprobe"],
      beschreibung: "Prüfbefehl der Vorschau-E2E (nur Testmodus)",
      ausfuehren: async (k: Kontext) => {
        const v = window.__fwVorschau!;
        k.amEnde(() => v.batch(() => ((v.liste.value = []), (v.ersetzt.value = []))));
        const hs: number[] = [];
        for (let i = 0; i < 3; i++) {
          const { koerper } = await k.kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [8, 8, 4 + 2 * i] } }, { signal: k.signal });
          k.belegen(koerper);
          hs.push(koerper);
        }
        const ids = [...k.zustand().szene.objekte.keys()];
        v.batch(() => {
          v.liste.value = hs.map((h, i) => ({ handle: h, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -30 + 20 * i, -40, 0, 1], stil: i === 1 ? ("ziel" as const) : ("vorschau" as const) }));
          v.ersetzt.value = ids.slice(0, 2);
        });
        await k.frage({ hinweis: "Vorschau-Liste – Esc beendet", punkt: false, felder: [], fertigErlaubt: true });
      },
    });
  });
  await ruhig();
  const h0 = await handles();
  const ohne = await bildMs();

  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("vorschauprobe");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("test.vorschauliste");
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl).toBe(3);
  const v = (await szene()).ansicht!.vorschau;
  expect(v.matrizen).toEqual([0, 1, 2].map((i) => verschiebung([-30 + 20 * i, -40, 0])));
  expect(v.stile).toEqual(["vorschau", "ziel", "vorschau"]);
  expect([...v.ausgeblendet].sort()).toEqual([a.id, b.id].sort());
  expect(await handles()).toBe(h0 + 3);
  const mit = await bildMs();
  console.log(`Bildzeit (SwiftShader, Median/p95 ms): ohne ${ohne.median.toFixed(2)}/${ohne.p95.toFixed(2)} · mit 3 Vorschaukörpern ${mit.median.toFixed(2)}/${mit.p95.toFixed(2)}`);
  expect(mit.median - ohne.median).toBeLessThan(4);
  await s.seite.screenshot({ path: ".e2e-ergebnisse/vorschau-liste.png" });

  // Esc: Liste leer, Originale wieder sichtbar, Kern-Handles frei (Aufräumen nach dem Befehl)
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl).toBe(0);
  expect((await szene()).ansicht!.vorschau.ausgeblendet).toEqual([]);
  await ruhig();
  await expect.poll(handles, { timeout: 10_000 }).toBe(h0);
});

test("keine unbehandelten Fehler", async () => {
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
