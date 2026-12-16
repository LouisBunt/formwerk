// Plugin-Regal in der echten App (docs/plugins.md#verteilen): ein Plugin aus dem Plugin-Ordner steht nach dem Start im
// Katalog und baut, ein kaputtes daneben hält den Start nicht auf, ein abgeschaltetes fehlt; ein .fwplugin per
// Doppelklick (nachgestellt über den Testhaken) kommt nach der Rückfrage sofort dazu – ohne Neustart; eine neue
// Fassung per Ziehen aufs Fenster ersetzt die laufende (der alte Ordner bleibt erhalten); während ein Befehl läuft,
// wird nichts abgelegt.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { zipSync } from "fflate";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { id: string }[]; befehl: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const volumen = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.volumen(id), id);
const objekt = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.objekt(id), id) as Promise<{ erzeuger?: { art: string; plugin?: { id: string; version?: string } } }>;
const verbunden = (id: string) => s.seite.evaluate((id) => !!window.__fwZelle!.zustand(id)?.verbunden, id);
const dialoge = () => s.app.evaluate(({ app }) => (app as unknown as { formwerkPlugins: { dialoge: { message: string; detail: string }[] } }).formwerkPlugins.dialoge.map((x) => ({ ...x })));

// Ein Quader-Erzeuger als eigenständiges Plugin: Kante in mm, Grundfläche Kante², Höhe hoehe × Kante
const plugin = (id: string, art: string, name: string, version = "1.0.0", hoehe = 1) => ({
  "plugin.json": JSON.stringify({ id, name, version, api: 1, autor: "E2E" }),
  "plugin.js": `export default function (fw) {
  fw.erzeuger({
    art: ${JSON.stringify(art)}, version: 1, name: ${JSON.stringify(name)},
    parameter: { kante: fw.mm(20, { name: "Kante", min: 1, max: 200 }) },
    katalog: { symbol: "■", suchbegriffe: [${JSON.stringify(name.toLowerCase())}], beschreibung: "E2E-Probe" },
    async bauen(plan, kern) {
      const k = plan.kante;
      const handle = await kern.quader({ ecke: [-k / 2, -k / 2, 0], groesse: [k, k, ${hoehe} * k] });
      return { teile: [{ rolle: ${JSON.stringify(art)}, name: ${JSON.stringify(name)}, handle }] };
    },
  });
}
`,
});

const d = mkdtempSync(join(tmpdir(), "formwerk-e2e-plugins-"));
const ordner = join(d, "Plugins");
const nutzerdaten = join(d, "nutzer");

async function aufrufen(name: string, art: string) {
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(name);
  await s.seite.keyboard.press("Enter");
  // Fremde Plugins: Befehl im Namensraum ihrer Id (hier heißen Plugin und Art gleich) – bruecke.ts zellenBefehl
  await expect.poll(async () => (await szene()).befehl).toBe(`erzeuger.${art}.${art}`);
}
async function bauen(kante: number) {
  const feld = s.seite.getByRole("textbox", { name: "Kante", exact: true });
  await feld.fill(String(kante));
  await feld.press("Tab");
  await ruhig();
  await canvas().hover();
  for (let i = 0; i < 3 && (await szene()).befehl; i++) {
    await s.seite.keyboard.press("Enter");
    await ruhig();
  }
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  return (await szene()).objekte.at(-1)!.id;
}

test.beforeAll(async () => {
  for (const [id, art, name] of [["wuerfelprobe", "wuerfelprobe", "Würfelprobe"], ["aus-probe", "ausprobe", "Ausprobe"]]) {
    mkdirSync(join(ordner, id), { recursive: true });
    for (const [datei, inhalt] of Object.entries(plugin(id, art, name))) writeFileSync(join(ordner, id, datei), inhalt);
  }
  mkdirSync(join(ordner, "kaputt"));
  writeFileSync(join(ordner, "kaputt", "plugin.json"), "{ kein json");
  mkdirSync(nutzerdaten);
  writeFileSync(join(nutzerdaten, "plugins.json"), JSON.stringify({ aus: ["aus-probe"] }));
  const zip = (dateien: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(dateien).map(([k, v]) => [k, new TextEncoder().encode(v)])));
  writeFileSync(join(d, "klotz.fwplugin"), zip(plugin("klotzprobe", "klotzprobe", "Klotzprobe")));
  writeFileSync(join(d, "klotz-2.fwplugin"), zip(plugin("klotzprobe", "klotzprobe", "Klotzprobe", "2.0.0", 2)));
  writeFileSync(join(d, "stab.fwplugin"), zip(plugin("stabprobe", "stabprobe", "Stabprobe", "1.0.0", 5)));
  writeFileSync(join(d, "wuerfel-2.fwplugin"), zip(plugin("wuerfelprobe", "wuerfelprobe", "Würfelprobe", "2.0.0", 3)));
  // Für die Konsole: bauen wirft in Zeile 6; ein Plugin mit Syntaxfehler
  const manifest = (id: string, name: string) => JSON.stringify({ id, name, version: "1.0.0", api: 1 });
  writeFileSync(
    join(d, "fehler.fwplugin"),
    zip({
      "plugin.json": manifest("fehlerprobe", "Fehlerprobe"),
      "plugin.js": ["export default function (fw) {", "  fw.erzeuger({", '    art: "fehlerprobe", version: 1, name: "Fehlerprobe",', '    parameter: { kante: fw.mm(20, { name: "Kante" }) },', "    async bauen(plan, kern) {", '      throw new Error("Absichtlich kaputt");', "    },", "  });", "}", ""].join("\n"),
    }),
  );
  writeFileSync(join(d, "syntax.fwplugin"), zip({ "plugin.json": manifest("syntaxprobe", "Syntaxprobe"), "plugin.js": "export default function (fw) {\n  fw.erzeuger({ art: 'x'\n}\n" }));
  s = await appStarten({ ordner: nutzerdaten, env: { FORMWERK_PLUGINS: ordner } });
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
  rmSync(d, { recursive: true, force: true });
});

test("Plugin aus dem Plugin-Ordner: im Katalog, baut einen Würfel; kaputtes und abgeschaltetes stören nicht", async () => {
  await aufrufen("Würfelprobe", "wuerfelprobe");
  const id = await bauen(30);
  expect(await volumen(id)).toBeCloseTo(27000, 3);
  const e = (await objekt(id)).erzeuger;
  expect(e?.art).toBe("wuerfelprobe--wuerfelprobe");
  expect(e?.plugin?.id).toBe("wuerfelprobe");
  const liste = await s.seite.evaluate(() => window.formwerk!.pluginsListe!());
  expect(liste.ok).toBe(true);
  const kurz = liste.ok ? liste.wert.map((p) => `${p.quelle}:${p.id}:${p.aktiv ? "an" : "aus"}${p.ungueltig ? ":kaputt" : ""}`) : [];
  expect(kurz).toEqual(["mitgeliefert:cosplay:an", "mitgeliefert:deko:an", "mitgeliefert:drehknopf:an", "mitgeliefert:gridfinity:an", "mitgeliefert:kabelclip:an", "mitgeliefert:lochwand:an", "mitgeliefert:stapelboxen:an", "mitgeliefert:vase:an", "nutzer:aus-probe:aus", "nutzer:kaputt:an:kaputt", "nutzer:wuerfelprobe:an"]);
  // Nur die eingeschalteten, gültigen laufen in einer Zelle
  const laeuft = await s.seite.evaluate(() => ["vase", "wuerfelprobe", "aus-probe", "kaputt"].map((id) => !!window.__fwZelle!.zustand(id)?.verbunden));
  expect(laeuft).toEqual([true, true, false, false]);
});

test(".fwplugin per Doppelklick: Rückfrage, installiert, sofort im Katalog", async () => {
  // Der Reiter „Erzeuger“ im Band steht offen: er muss den neuen Befehl zeigen, ohne dass jemand umschaltet
  await s.seite.getByTestId("werkzeug-reiter-erzeuger").click();
  await expect(s.seite.getByTestId("band-erzeuger.vase")).toBeVisible();
  await expect(s.seite.getByTestId("band-erzeuger.klotzprobe.klotzprobe")).toHaveCount(0);
  await s.app.evaluate(async ({ app }, pfad) => {
    const h = (app as unknown as { formwerkPlugins: { paketOeffnen(p: string): Promise<void> } }).formwerkPlugins;
    await h.paketOeffnen(pfad);
  }, join(d, "klotz.fwplugin"));
  expect((await dialoge()).map((x) => x.message)).toEqual(["Plugin „Klotzprobe“ 1.0.0 installieren?"]);
  // Die Oberfläche lädt nach dem Senden – erst dann steht der Befehl im Katalog, und die Leisten zeichnen neu
  await expect.poll(() => verbunden("klotzprobe")).toBe(true);
  await expect(s.seite.getByTestId("band-erzeuger.klotzprobe.klotzprobe")).toBeVisible();
  await s.seite.getByTestId("werkzeug-reiter-modellieren").click();
  await aufrufen("Klotzprobe", "klotzprobe");
  const id = await bauen(10);
  expect(await volumen(id)).toBeCloseTo(1000, 3);
  expect((await objekt(id)).erzeuger?.plugin?.version).toBe("1.0.0");
});

test("Neue Fassung aufs Fenster gezogen: „ersetzen?“, läuft sofort, der alte Ordner bleibt umbenannt erhalten", async () => {
  await s.seite.evaluate((pfad) => window.__fwAblegen!([{ name: "klotz-2.fwplugin", daten: "", pfad }]), join(d, "klotz-2.fwplugin"));
  const frage = (await dialoge()).at(-1)!;
  expect(frage.message).toBe("Plugin „Klotzprobe“ 2.0.0 ersetzen?");
  expect(frage.detail).toContain("Installiert ist 1.0.0.");
  expect(frage.detail).toContain("bleibt umbenannt im Plugin-Ordner liegen"); // im Test nie der Papierkorb
  await expect(s.seite.locator(".meldung2")).toContainText("Plugin „Klotzprobe“ 2.0.0 ersetzt");
  // Der Klotz aus dem Test davor ist noch gewählt: der Befehl bearbeitet ihn – jetzt mit dem Code der neuen Fassung
  const anzahl = (await szene()).objekte.length;
  await aufrufen("Klotzprobe", "klotzprobe");
  const id = await bauen(12);
  expect((await szene()).objekte.length).toBe(anzahl);
  expect(await volumen(id)).toBeCloseTo(2 * 12 ** 3, 3);
  expect((await objekt(id)).erzeuger?.plugin?.version).toBe("2.0.0");
  const alt = readdirSync(ordner).filter((n) => n.startsWith("klotzprobe.alt-"));
  expect(alt).toHaveLength(1);
  expect(JSON.parse(readFileSync(join(ordner, alt[0], "plugin.json"), "utf8")).version).toBe("1.0.0");
  // Die Liste kennt nur das Plugin selbst, nicht den alten Ordner
  const liste = await s.seite.evaluate(() => window.formwerk!.pluginsListe!());
  expect(liste.ok && liste.wert.filter((p) => p.id.startsWith("klotzprobe")).map((p) => `${p.id}@${p.version}`)).toEqual(["klotzprobe@2.0.0"]);
});

test("Während ein Befehl läuft, wird kein Paket abgelegt – Meldung statt Rückfrage", async () => {
  const vorher = (await dialoge()).length;
  await aufrufen("Würfelprobe", "wuerfelprobe");
  await s.seite.evaluate((pfad) => window.__fwAblegen!([{ name: "klotz.fwplugin", daten: "", pfad }]), join(d, "klotz.fwplugin"));
  await expect(s.seite.locator(".meldung2")).toContainText("läuft noch – erst beenden");
  expect((await dialoge()).length).toBe(vorher);
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("Während ein Befehl läuft: ein neues Plugin lädt sofort, die neue Fassung des laufenden erst nach dem Befehl", async () => {
  const oeffnen = (pfad: string) =>
    s.app.evaluate(async ({ app }, p) => {
      await (app as unknown as { formwerkPlugins: { paketOeffnen(p: string): Promise<void> } }).formwerkPlugins.paketOeffnen(p);
    }, pfad);
  await aufrufen("Würfelprobe", "wuerfelprobe");
  await oeffnen(join(d, "stab.fwplugin"));
  await expect.poll(() => verbunden("stabprobe")).toBe(true);
  expect((await szene()).befehl).toBe("erzeuger.wuerfelprobe.wuerfelprobe");
  // Die neue Fassung des laufenden Plugins wartet: der Befehl läuft mit der alten Zelle zu Ende
  await oeffnen(join(d, "wuerfel-2.fwplugin"));
  await expect(s.seite.locator(".meldung2")).toContainText("startet, sobald „Würfelprobe“ beendet ist");
  const id = await bauen(10);
  expect(await volumen(id)).toBeCloseTo(1000, 3);
  expect((await objekt(id)).erzeuger?.plugin?.version).toBe("1.0.0");
  await expect(s.seite.locator(".meldung2")).toContainText("Plugin „Würfelprobe“ 2.0.0 ersetzt");
  // Danach rechnet der Befehl mit der neuen Fassung (der eben gebaute Würfel ist gewählt → bearbeiten)
  await aufrufen("Würfelprobe", "wuerfelprobe");
  const id2 = await bauen(12);
  expect(id2).toBe(id);
  expect(await volumen(id2)).toBeCloseTo(3 * 12 ** 3, 3);
  expect((await objekt(id2)).erzeuger?.plugin?.version).toBe("2.0.0");
});

test("Einstellungen → Plugins: Liste, aus/an wirkt sofort (Sperre bietet „einschalten“), entfernen, über die Sperre neu installieren, Ordner zeigen", async () => {
  type Haken = { gezeigt: string[]; waehlen: string | null };
  const haken = () => s.app.evaluate(({ app }) => ({ ...(app as unknown as { formwerkPlugins: Haken }).formwerkPlugins }));
  const waehlen = (p: string | null) => s.app.evaluate(({ app }, p) => void ((app as unknown as { formwerkPlugins: Haken }).formwerkPlugins.waehlen = p), p);
  const zeile = (id: string) => s.seite.getByTestId(`plugin-${id}`);
  const vonArt = async (art: string) => {
    for (const o of (await szene()).objekte) if ((await objekt(o.id)).erzeuger?.art === art) return o.id;
    throw new Error(`kein Objekt der Art ${art}`);
  };
  const oeffnen = async () => {
    await canvas().hover();
    await s.seite.keyboard.press("Space");
    await s.seite.keyboard.type("Plugins");
    await s.seite.keyboard.press("Enter");
    await expect(s.seite.getByTestId("einstellungen")).toBeVisible();
  };
  // Über die Befehlssuche geöffnet: der Bereich „Plugins“ mit Ordner, allen Zell-Plugins und den eingebauten
  await oeffnen();
  await expect(s.seite.getByTestId("einst-bereich-plugins")).toHaveClass(/an/);
  await expect(s.seite.getByTestId("plugin-ordner")).toHaveText(ordner);
  for (const [id, z] of [["vase", "an"], ["wuerfelprobe", "an"], ["aus-probe", "aus"], ["kaputt", "kaputt"], ["klotzprobe", "an"], ["stabprobe", "an"]]) await expect(zeile(id)).toHaveAttribute("data-zustand", z);
  await expect(zeile("vase")).toContainText("mitgeliefert");
  await expect(zeile("wuerfelprobe")).toContainText("selbst geholt");
  await expect(s.seite.getByTestId("plugin-entfernen-vase")).toHaveCount(0); // mitgelieferte: nur aus
  await expect(s.seite.getByTestId("plugin-eingebaut")).toContainText("Gehäuse");
  await expect(s.seite.getByTestId("plugin-eingebaut")).not.toContainText("Gridfinity"); // jetzt ein Zell-Plugin
  await expect(zeile("gridfinity")).toHaveAttribute("data-zustand", "an");
  await expect(zeile("gridfinity")).toContainText("mitgeliefert");
  await expect(s.seite.getByTestId("plugin-eingebaut")).not.toContainText("Drehknopf"); // jetzt ein Zell-Plugin
  await expect(zeile("drehknopf")).toHaveAttribute("data-zustand", "an");
  await expect(zeile("drehknopf")).toContainText("mitgeliefert");
  await expect(s.seite.getByTestId("einst-reset-plugins")).toHaveCount(0);
  await s.seite.getByTestId("plugin-ordner-zeigen").click();
  await expect.poll(async () => (await haken()).gezeigt).toEqual([ordner]);

  // Aus: die Zelle geht, der Befehl auch; die Würfel bleiben, gesperrt – und die Sperre bietet „einschalten“ an
  // Wie ein Mensch: auf den Schalter klicken (das Kästchen selbst ist unsichtbar; die Liste ist länger als die Seite)
  await zeile("wuerfelprobe").locator("label.e-schalter").click();
  await expect(zeile("wuerfelprobe")).toHaveAttribute("data-zustand", "aus");
  await expect(s.seite.getByTestId("plugin-zustand-wuerfelprobe")).toContainText("nur lesbar");
  await expect.poll(() => verbunden("wuerfelprobe")).toBe(false);
  await s.seite.keyboard.press("Escape");
  const wuerfel = await vonArt("wuerfelprobe--wuerfelprobe");
  await s.seite.getByTestId(`outliner-${wuerfel}`).click();
  await expect(s.seite.getByTestId("erzeuger-sperre")).toContainText("Plugin „Würfelprobe“ fehlt – nur lesbar");
  await s.seite.getByTestId("erzeuger-plugin-an").click();
  await expect.poll(() => verbunden("wuerfelprobe")).toBe(true);
  await expect(s.seite.getByTestId("erzeuger-sperre")).toHaveCount(0);

  // Entfernen: Rückfrage im Fenster, der Ordner bleibt umbenannt erhalten; die Klötze bieten danach „installieren …“
  await oeffnen();
  const altVorher = readdirSync(ordner).filter((n) => n.startsWith("klotzprobe.alt-")).length;
  await s.seite.getByTestId("plugin-entfernen-klotzprobe").click();
  await s.seite.getByTestId("plugin-entfernen-ja-klotzprobe").click();
  await expect(zeile("klotzprobe")).toHaveCount(0);
  await expect.poll(() => verbunden("klotzprobe")).toBe(false);
  expect(readdirSync(ordner).filter((n) => n.startsWith("klotzprobe.alt-")).length).toBe(altVorher + 1);
  await expect(s.seite.locator(".meldung2")).toContainText("Plugin „Klotzprobe“ entfernt");
  await s.seite.keyboard.press("Escape");
  const klotz = await vonArt("klotzprobe--klotzprobe");
  await s.seite.getByTestId(`outliner-${klotz}`).click();
  await expect(s.seite.getByTestId("erzeuger-sperre")).toContainText("Plugin „Klotzprobe“ fehlt");
  await waehlen(join(d, "klotz-2.fwplugin"));
  await s.seite.getByTestId("erzeuger-plugin-installieren").click();
  await expect.poll(() => verbunden("klotzprobe")).toBe(true);
  await expect(s.seite.getByTestId("erzeuger-sperre")).toHaveCount(0);
  expect((await dialoge()).at(-1)!.message).toBe("Plugin „Klotzprobe“ 2.0.0 installieren?");
  await waehlen(null);
});

test("Konsole: Fehler aus dem Plugin mit Zeile in plugin.js – im Bau und beim Start", async () => {
  const oeffnen = (pfad: string) =>
    s.app.evaluate(async ({ app }, p) => {
      await (app as unknown as { formwerkPlugins: { paketOeffnen(p: string): Promise<void> } }).formwerkPlugins.paketOeffnen(p);
    }, pfad);
  await oeffnen(join(d, "fehler.fwplugin"));
  await oeffnen(join(d, "syntax.fwplugin"));
  await expect.poll(() => verbunden("fehlerprobe")).toBe(true);
  // Die Vorschau scheitert in Zeile 6 – die Meldung nennt die Stelle
  await aufrufen("Fehlerprobe", "fehlerprobe");
  await ruhig();
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  // Einstellungen → Plugins: die Konsole beider Plugins
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+,");
  await s.seite.getByTestId("einst-bereich-plugins").click();
  await s.seite.getByTestId("plugin-konsole-knopf-fehlerprobe").click();
  const k = s.seite.getByTestId("plugin-konsole-fehlerprobe");
  await expect(k).toContainText("Absichtlich kaputt (plugin.js:6)");
  await expect(k).toContainText(/plugin\.js:6:\d+/);
  await expect(k).toContainText("Bauen");
  await s.seite.getByTestId("plugin-konsole-knopf-syntaxprobe").click();
  const ks = s.seite.getByTestId("plugin-konsole-syntaxprobe");
  await expect(ks).toContainText("startet nicht");
  console.log(`Syntaxfehler in der Konsole: ${await ks.innerText()}`);
  await expect(s.seite.getByTestId("plugin-zustand-syntaxprobe")).toContainText("Startet nicht");
  await s.seite.getByTestId("plugin-konsole-leeren-fehlerprobe").click();
  await expect(s.seite.getByTestId("plugin-konsole-knopf-fehlerprobe")).toHaveCount(0);
  await s.seite.keyboard.press("Escape");
});
