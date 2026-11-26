// Bearbeiten-Oberfläche der Erzeuger in der echten App mit echten Tasten und
// Maus: Umschalt+E öffnet den Erzeuger, der Outliner-Doppelklick und „Parameter ändern“ ebenso; ein skaliertes Objekt
// meldet „skaliert – …“ und startet nichts; ein verwaistes Merkmal ist sichtbar (Eigenschaften, Outliner-Marke) und
// löschbar (ein Schritt, Strg+Z stellt her); zwei Körper → Knöpfe in fester Reihenfolge mit dem Ziel im Knopf,
// „Abziehen von ‚A‘“ rechnet sofort, ein Körper → keine Boolean-Knöpfe.
// Der Erzeuger ist ein Test-Quader (window.__fwBearbeiten, nur im Testmodus) – die Abläufe sind dieselben wie beim
// Gehäuse, nur ohne dessen Geometrie (angemeldet in start.tsx über bearbeitenAnmelden). Mit eigenem Build:
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/erzeuger.spec.ts
import { expect, test } from "@playwright/test";
import type { BeliebigerErzeuger } from "../src/erzeuger/typen.ts";
import { appStarten, fw, type Sitzung, vorschlaege } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Objekt = { id: string; art: string; name: string; handle: number | null; platzierung: number[]; sichtbar: boolean };
type Szene = { objekte: Objekt[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const volumen = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.volumen(id), id);
const objekt = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.objekt(id), id) as Promise<{ merkmale?: { id: string; verwaist?: boolean }[]; basisHandle?: number; handle: number; erzeuger?: { parameter: Record<string, unknown> } } | null>;
const nahe = (ist: number, soll: number, rel = 1e-6) => expect(Math.abs(ist - soll), `ist ${ist}, soll ${soll}`).toBeLessThanOrEqual(1e-9 + rel * Math.abs(soll));
const zeile = (id: string) => s.seite.getByTestId(`outliner-${id}`);
const meldung = () => s.seite.locator(".meldung2");
const LOCH = Math.PI * 2 * 2 * 4; // Sackloch r 2, Tiefe 4

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  // Test-Erzeuger „E2E-Quader“ (breite × tiefe × hoehe) und die Merkmal-Art „e2eloch“ (Sackloch r 2 längs −achse)
  await s.seite.evaluate(() => {
    const h = window.__fwBearbeiten!;
    h.erzeuger(
      (z) =>
        ({
          art: "e2equader",
          version: 1,
          befehl: "test.e2equader",
          name: "E2E-Quader",
          schema: z.object({ breite: z.number().min(5).max(200), tiefe: z.number().min(5).max(200), hoehe: z.number().min(1).max(100) }),
          vorgaben: () => ({ breite: 30, tiefe: 20, hoehe: 10 }),
          plan: (p: unknown) => ({ ok: true, plan: p }),
          bauen: async (_kern: unknown, p: { breite: number; tiefe: number; hoehe: number }, o: { cache: { werkzeug(w: unknown): Promise<number> } }) => {
            const handle = await o.cache.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [p.breite, p.tiefe, p.hoehe] });
            return { teile: [{ rolle: "kasten", name: "E2E-Quader", handle, anordnung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], druckbar: true }], info: [], hinweise: [] };
          },
          fragen: () => ({ felder: [{ id: "breite", name: "Breite", einheit: "mm" }, { id: "tiefe", name: "Tiefe", einheit: "mm" }, { id: "hoehe", name: "Höhe", einheit: "mm" }] }),
        }) as unknown as BeliebigerErzeuger,
    );
    h.merkmalArt({
      art: "e2eloch",
      werkzeuge: (_m, orte) => orte.map((o) => ({ art: "zylinder", basis: [o.p[0] + o.achse[0] * 0.5, o.p[1] + o.achse[1] * 0.5, o.p[2] + o.achse[2] * 0.5], achse: [-o.achse[0], -o.achse[1], -o.achse[2]], radius: 2, hoehe: 4.5, rolle: "schaft" })),
    });
  });
});
test.afterAll(async () => {
  await s?.beenden();
});

// Neuen E2E-Quader über die Suche anlegen (Leertaste, Name, Enter, Enter = Vorgaben bzw. „zuletzt benutzt“); liefert
// die Id – das Volumen muss zu den gespeicherten Parametern passen
async function neuerQuader(): Promise<string> {
  const vorher = new Set((await szene()).objekte.map((o) => o.id));
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape"); // Auswahl aufheben – sonst öffnet der Befehl den gewählten Quader (Einstieg a)
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([]);
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("e2equader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("test.e2equader");
  await expect.poll(async () => (await szene()).hinweis).toBe("E2E-Quader – Werte eingeben, Enter übernimmt");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  const neu = (await szene()).objekte.filter((o) => !vorher.has(o.id));
  expect(neu).toHaveLength(1);
  const p = (await objekt(neu[0].id))!.erzeuger!.parameter as { breite: number; tiefe: number; hoehe: number };
  nahe(await volumen(neu[0].id), p.breite * p.tiefe * p.hoehe);
  return neu[0].id;
}

let id = "";

test("Umschalt+E öffnet den Erzeuger: Felder vorbelegt, „40“ Enter → ein Schritt, Id bleibt", async () => {
  id = await neuerQuader();
  expect((await objekt(id))!.erzeuger!.parameter).toEqual({ breite: 30, tiefe: 20, hoehe: 10 }); // frische App: Vorgaben
  await zeile(id).click();
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([id]);
  // Eigenschaften: „Erzeuger · E2E-Quader · Breite 30 · Tiefe 20 · Höhe 10“ mit dem Knopf
  await expect(s.seite.getByTestId("erzeuger-kurz")).toHaveText("Breite 30 · Tiefe 20 · Höhe 10");
  await expect(s.seite.getByTestId("parameter-aendern")).toBeEnabled();
  await expect(s.seite.getByTestId(`marke-${id}`)).toHaveText("✎");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Shift+E");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.bearbeiten");
  await expect.poll(async () => (await szene()).hinweis).toBe("E2E-Quader bearbeiten – Werte ändern, Enter übernimmt");
  await expect(s.seite.getByTestId("feld-Breite")).toHaveValue("30");
  await s.seite.keyboard.type("40"); // die erste Ziffer ersetzt den Wert im ersten Feld (tastatur.ts)
  await s.seite.keyboard.press("Enter"); // übernimmt die Werte (Vorschau) …
  await ruhig();
  await expect(s.seite.getByTestId("feld-Breite")).toHaveValue("40");
  await s.seite.keyboard.press("Enter"); // … Enter mit unveränderten Werten = fertig
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  expect((await szene()).objekte.map((o) => o.id)).toEqual([id]);
  nahe(await volumen(id), 40 * 20 * 10);
  // Klick auf die schon gewählte Zeile ist kein Schritt → Umschalt+E justiert die Anlage nach (Regler-Redo)
  await expect(s.seite.getByTestId("rueckgaengig")).toHaveAttribute("title", "Rückgängig: E2E-Quader");
});

test("Outliner-Doppelklick und „Parameter ändern“ öffnen denselben Erzeuger; Esc ändert nichts", async () => {
  // Doppelklick aufs Auge blendet zweimal um, öffnet aber nichts
  await s.seite.getByTestId(`auge-${id}`).dblclick();
  await expect.poll(async () => (await szene()).objekte.find((o) => o.id === id)?.sichtbar).toBe(true);
  expect((await szene()).befehl).toBe(null);
  await zeile(id).dblclick();
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.bearbeiten");
  await expect.poll(async () => (await szene()).hinweis).toBe("E2E-Quader bearbeiten – Werte ändern, Enter übernimmt");
  await expect(s.seite.getByTestId("feld-Breite")).toHaveValue("40");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  // Knopf in den Eigenschaften (der Befehls-Reiter ging mit Esc zu)
  await zeile(id).click();
  await s.seite.getByTestId("parameter-aendern").click();
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.bearbeiten");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  nahe(await volumen(id), 40 * 20 * 10);
});

test("Skaliertes Objekt → Meldung „skaliert – …“ bei Umschalt+E und Doppelklick, Knopf aus; nichts startet", async () => {
  const q = await neuerQuader();
  // gleichmäßig skalieren (Faktor 2) – die Platzierung ändert sich, der Erzeuger bleibt
  const r = await s.seite.evaluate(
    (q) =>
      window.__fwBearbeiten!.aufbau(async (k, h) => {
        const o = k.zustand().szene.objekte.get(q)!;
        k.uebernehmen("Skalieren (Test)", { szene: h.mitObjekt(k.zustand().szene, { ...o, platzierung: h.skalierung(2) }), auswahl: { objekte: [q], teile: [] } });
      }),
    q,
  );
  expect(r.status).toBe("fertig");
  await zeile(q).click();
  await expect(s.seite.getByTestId("parameter-aendern")).toBeDisabled();
  await expect(s.seite.getByTestId("erzeuger-sperre")).toContainText("skaliert – Skalierung zurücksetzen oder einbacken (macht flach)");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Shift+E");
  await expect(meldung()).toContainText("skaliert – Skalierung zurücksetzen oder einbacken (macht flach)");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  await s.seite.locator(".meldung2").click(); // wegklicken
  await zeile(q).dblclick();
  await expect(meldung()).toContainText("skaliert – Skalierung zurücksetzen");
  expect((await szene()).befehl).toBe(null);
  // kein Bearbeiten-Schritt (der letzte ist die Auswahl per Klick), Platzierung und Parameter unverändert
  await expect(s.seite.getByTestId("rueckgaengig")).not.toHaveAttribute("title", /geändert/);
  expect((await szene()).objekte.find((o) => o.id === q)?.platzierung).toEqual([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1]);
});

test("Verwaistes Merkmal: nach dem Bearbeiten verwaist, sichtbar (Eigenschaften, Marke „!“), löschbar als ein Schritt; Strg+Z stellt her", async () => {
  // Sackloch in der rechten Wand mit Bezugs-Anker „rechts“ – der Test-Quader liefert keine Bezugsflächen, also verwaist
  // es beim nächsten Nachrechnen (Bezugsrolle fehlt)
  const r = await s.seite.evaluate(
    (id) =>
      window.__fwBearbeiten!.aufbau(async (k, h) => {
        const o = k.zustand().szene.objekte.get(id);
        if (o?.art !== "koerper") throw new Error("kein Körper");
        const m = { id: "m1", art: "e2eloch", version: 1, parameter: {}, flaechen: [], orte: [{ p: [40, 10, 5] as [number, number, number], achse: [1, 0, 0] as [number, number, number], x: [0, 1, 0] as [number, number, number], tiefe: 4, anker: { bezug: "rechts", u: 10, v: 5, richtung: [0, 0, 1] as [number, number, number] } }] };
        const n = await h.merkmaleNachrechnen(k.kern, { basis: o.handle, merkmale: [m], belegen: (x) => k.belegen(x) });
        k.uebernehmen("Merkmal (Test)", { szene: h.mitObjekt(k.zustand().szene, { ...o, handle: n.handle, basisHandle: o.handle, merkmale: n.merkmale }), auswahl: { objekte: [id], teile: [] } });
      }),
    id,
  );
  expect(r.status).toBe("fertig");
  nahe(await volumen(id), 8000 - LOCH);
  await zeile(id).click();
  await expect(s.seite.getByTestId("merkmal-m1")).toContainText("aktiv");
  // Umschalt+E, Breite 50: beim Nachrechnen findet der Anker „rechts“ nicht → verwaist, nicht abgezogen, Daten bleiben
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Shift+E");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.bearbeiten");
  await s.seite.keyboard.type("50");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  nahe(await volumen(id), 50 * 20 * 10);
  expect((await objekt(id))?.merkmale?.[0]).toMatchObject({ id: "m1", verwaist: true });
  await expect(s.seite.getByTestId("merkmal-m1")).toContainText("verwaist – neu platzieren oder löschen");
  await expect(s.seite.getByTestId(`marke-${id}`)).toHaveText("!");
  await expect(s.seite.getByTestId("merkmal-neu-m1")).toBeDisabled(); // die Merkmal-Art hat keine Platzier-Funktion
  // Löschen: ein Schritt, Volumen gleich (es war nicht abgezogen), Merkmale und basis weg
  const handle = (await objekt(id))!.handle;
  await s.seite.getByTestId("merkmal-loeschen-m1").click();
  await ruhig();
  await expect.poll(async () => (await objekt(id))?.merkmale).toBeUndefined();
  expect((await objekt(id))?.handle).toBe(handle);
  expect((await objekt(id))?.basisHandle).toBeUndefined();
  nahe(await volumen(id), 50 * 20 * 10);
  await expect(s.seite.getByTestId("e-merkmale")).toHaveCount(0);
  await expect(s.seite.getByTestId("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Merkmal „e2eloch“ gelöscht");
  // Strg+Z: das verwaiste Merkmal ist wieder da
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+Z");
  await expect.poll(async () => (await objekt(id))?.merkmale?.[0]?.verwaist).toBe(true);
  await expect(s.seite.getByTestId("merkmal-m1")).toContainText("verwaist");
});

test("Zwei Körper → Vereinen, Abziehen von ‚A‘, Schneiden, Aufs Bett; Abziehen rechnet sofort; ein Körper → keine Booleans", async () => {
  const r = await s.seite.evaluate(() =>
    window.__fwBearbeiten!.aufbau(async (k, h) => {
      let sz = k.zustand().szene;
      for (const [id, x] of [["gr5a", 0], ["gr5b", 10]] as const) {
        const handle = (await k.kern.anfrage("primitiv", { def: { art: "quader", ecke: [x, 60, 0], groesse: [20, 20, 20] } })).koerper;
        k.belegen(handle);
        sz = h.mitObjekt(sz, { id, name: id === "gr5a" ? "A" : "B", art: "koerper", handle, platzierung: [...h.EINS], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] });
      }
      k.uebernehmen("Würfel (Test)", { szene: sz, auswahl: { objekte: [], teile: [] } });
    }),
  );
  expect(r.status).toBe("fertig");
  // ein Körper: kein Vereinen/Abziehen/Schneiden (die Kontextleiste gibt es in der Anordnung „Klassisch“; die Werkstatt hebt im Band hervor)
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("klassisch"));
  await zeile("gr5a").click();
  // 1.1: die Leiste bleibt eine Zeile (vorschlaege liest auch, was hinter „+N ▾“ steht). Das runde Loch steht nur in
  // „Geführt“; hier bleibt „Auf den Boden legen“ unter den 9 und das Loch ist über die Suche erreichbar
  await expect.poll(async () => vorschlaege(s.seite)).toContain("transform.aufBett");
  expect(await vorschlaege(s.seite)).not.toContain("koerper.loch");
  expect(await vorschlaege(s.seite)).not.toContain("koerper.vereinen");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("auf den boden");
  await expect(s.seite.getByTestId("befehlssuche").locator(".suche-zeile").first()).toContainText("Auf den Boden legen");
  await s.seite.keyboard.press("Escape");
  await expect(s.seite.getByTestId("befehlssuche")).toHaveCount(0);
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual(["gr5a"]);
  // Klick, Umschalt+Klick: Kombinieren vorn (Kontextleiste), Ziel im Knopf, Anordnen dahinter bis Auf den Boden,
  // danach nur noch Messen (1.1: Kollisionen prüfen)
  await zeile("gr5b").click({ modifiers: ["Shift"] });
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual(["gr5a", "gr5b"]);
  const ids = await vorschlaege(s.seite);
  expect(ids.slice(0, 3)).toEqual(["koerper.vereinen", "koerper.abziehen", "koerper.schneiden"]);
  expect(ids).toContain("transform.aufBett");
  expect(ids.slice(ids.indexOf("transform.aufBett") + 1).every((x) => x.startsWith("messen.")), ids.join(", ")).toBe(true);
  expect(ids).toContain("messen.kollisionen");
  expect(ids).toContain("transform.verschieben");
  expect(ids).not.toContain("transform.skalieren");
  await expect(s.seite.getByTestId("vorschlag-koerper.abziehen")).toContainText("Abziehen von ‚A‘");
  await s.seite.getByTestId("vorschlag-koerper.abziehen").click();
  await ruhig();
  await expect.poll(async () => (await szene()).objekte.some((o) => o.id === "gr5b")).toBe(false);
  nahe(await volumen("gr5a"), 8000 - 4000);
});
