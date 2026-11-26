// Autorenschleife (docs/plugins.md#erste-schritte): ein Plugin in ~/Formwerk/Plugins im eigenen Editor speichern –
// Formwerk lädt es neu, ohne Neustart. Gleiche Erzeuger: der laufende Befehl bleibt offen und rechnet seine Vorschau mit
// dem neuen Code; neue Parameter: das Plugin lädt ganz neu; kaputtes plugin.json: Grund in der Konsole; ein neu
// hineingelegter Ordner steht gleich im Katalog.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { id: string }[]; befehl: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const volumen = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.volumen(id), id);
const verbunden = (id: string) => s.seite.evaluate((id) => !!window.__fwZelle!.zustand(id)?.verbunden, id);
const starts = (id: string) => s.seite.evaluate((id) => window.__fwZelle!.zustand(id)?.rahmen ?? 0, id);

const d = mkdtempSync(join(tmpdir(), "formwerk-e2e-autoren-"));
const ordner = join(d, "Plugins");
const nutzerdaten = join(d, "nutzer");

// Ein Quader-Plugin: Grundfläche Kante², Höhe faktor × Kante; mit `zweiter` ein zusätzlicher Parameter; der Plan lehnt
// Kanten über `grenze` ab (gleiche Anmeldung für jede Grenze – ein Code-Tausch geht durch)
const code = (faktor: number, zweiter = false, grenze = 1000) => `// @ts-check
export default function (fw) {
  fw.erzeuger({
    art: "quaderbau", version: 1, name: "Quaderbau",
    parameter: { kante: fw.mm(20, { name: "Kante", min: 1, max: 200 })${zweiter ? ', rand: fw.mm(1, { name: "Rand" })' : ""} },
    katalog: { symbol: "▤", suchbegriffe: ["quaderbau"], beschreibung: "E2E-Autorenschleife" },
    plan(p) {
      if (p.kante > ${grenze}) throw fw.fehler("Zu groß für diese Fassung", "kante");
      return { plan: p };
    },
    async bauen(plan, kern) {
      const k = plan.kante;
      return { teile: [{ rolle: "quader", name: "Quaderbau", handle: await kern.quader({ ecke: [-k / 2, -k / 2, 0], groesse: [k, k, ${faktor} * k] }) }] };
    },
  });
}
`;
const schreiben = (datei: string, inhalt: string) => writeFileSync(join(ordner, "quaderbau", datei), inhalt);
const MANIFEST = JSON.stringify({ id: "quaderbau", name: "Quaderbau", version: "1.0.0", api: 1, autor: "Testautor" });

async function aufrufen() {
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("Quaderbau");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.quaderbau.quaderbau");
}
async function kante(wert: number) {
  const feld = s.seite.getByRole("textbox", { name: "Kante", exact: true });
  await feld.fill(String(wert));
  await feld.press("Tab");
  await ruhig();
}
async function fertig() {
  await canvas().hover();
  for (let i = 0; i < 3 && (await szene()).befehl; i++) {
    await s.seite.keyboard.press("Enter");
    await ruhig();
  }
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  return (await szene()).objekte.at(-1)!.id;
}

test.beforeAll(async () => {
  mkdirSync(join(ordner, "quaderbau"), { recursive: true });
  schreiben("plugin.json", MANIFEST);
  schreiben("plugin.js", code(1));
  mkdirSync(nutzerdaten);
  s = await appStarten({ ordner: nutzerdaten, env: { FORMWERK_PLUGINS: ordner } });
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
  rmSync(d, { recursive: true, force: true });
});

test("Speichern während der Befehl läuft: er bleibt offen, die Vorschau rechnet mit dem neuen Code, Enter baut ihn", async () => {
  await aufrufen();
  await kante(10);
  const rahmenVorher = await starts("quaderbau");
  schreiben("plugin.js", code(2)); // im Editor gespeichert
  await expect(s.seite.locator(".meldung2")).toContainText("„Quaderbau“ neu geladen");
  expect((await szene()).befehl).toBe("erzeuger.quaderbau.quaderbau");
  expect(await starts("quaderbau")).toBe(rahmenVorher); // derselbe Rahmen, nur ein neuer Worker
  await ruhig();
  const id = await fertig();
  expect(await volumen(id)).toBeCloseTo(2000, 3);
});

test("Neue Parameter: das Plugin lädt ganz neu – der nächste Lauf hat das neue Feld", async () => {
  schreiben("plugin.js", code(1, true));
  await expect(s.seite.locator(".meldung2")).toContainText("„Quaderbau“ neu geladen – neue Parameter oder Erzeuger");
  await expect.poll(() => verbunden("quaderbau")).toBe(true);
  await s.seite.keyboard.press("Escape"); // Auswahl weg: neuer Lauf statt Bearbeiten
  await aufrufen();
  await expect(s.seite.getByRole("textbox", { name: "Rand", exact: true })).toBeVisible();
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("Neue Parameter während eines Befehls warten aufs Ende – bis dahin rechnet der alte Code", async () => {
  schreiben("plugin.js", code(1)); // Ausgang ohne „rand“
  await expect(s.seite.locator(".meldung2")).toContainText("„Quaderbau“ neu geladen – neue Parameter oder Erzeuger");
  await expect.poll(() => verbunden("quaderbau")).toBe(true);
  await aufrufen();
  await kante(10);
  schreiben("plugin.js", code(3, true)); // neuer Parameter: kein Tausch möglich
  await expect(s.seite.locator(".meldung2")).toContainText("„Quaderbau“ lädt neu, sobald der Befehl fertig ist");
  await kante(12); // die Zelle läuft mit dem alten Code weiter (vorher scheiterte hier jede Eingabe)
  const id = await fertig();
  expect(await volumen(id)).toBeCloseTo(12 ** 3, 3);
  await expect(s.seite.locator(".meldung2")).toContainText("„Quaderbau“ neu geladen – neue Parameter oder Erzeuger");
  await expect.poll(() => verbunden("quaderbau")).toBe(true);
  await s.seite.keyboard.press("Escape");
});

test("Kaputt gespeichert, dann repariert – nach dem Befehl lädt nichts Veraltetes; ein neuer Plan-Fehler sperrt Enter", async () => {
  await aufrufen();
  await kante(10);
  schreiben("plugin.js", "export default function (fw) { kaputt( }"); // startet nicht: wartet aufs Befehlsende
  await expect(s.seite.locator(".meldung2")).toContainText("lädt neu, sobald der Befehl fertig ist");
  schreiben("plugin.js", code(2, true)); // repariert, dieselbe Anmeldung: der Tausch gelingt
  await expect(s.seite.locator(".meldung2")).toContainText(/„Quaderbau“ neu geladen$/);
  await ruhig();
  const id = await fertig();
  expect(await volumen(id)).toBeCloseTo(2 * 10 ** 3, 3);
  await s.seite.waitForTimeout(800); // Zweck: „es passiert nichts mehr“ – der Beobachter meldet mit 250 ms Entprellung, ein verspätetes Neuladen des kaputten Stands müsste in diesem Fenster auftauchen.
  expect(await verbunden("quaderbau")).toBe(true);
  await expect(s.seite.locator(".meldung2")).not.toContainText("startet nicht");
  // Neuer Code lehnt die laufenden Werte ab: die alte Vorschau gilt nicht mehr, Enter übernimmt sie nicht
  await s.seite.keyboard.press("Escape");
  await aufrufen();
  await kante(10);
  schreiben("plugin.js", code(2, true, 5));
  await expect(s.seite.locator(".meldung2")).toContainText(/„Quaderbau“ neu geladen$/);
  await expect(s.seite.getByTestId("abgelehnt")).toContainText("kante: Zu groß für diese Fassung");
  await ruhig();
  await canvas().hover();
  await s.seite.keyboard.press("Enter");
  await expect(s.seite.getByTestId("abgelehnt")).toContainText("Mit diesen Werten geht es nicht");
  expect((await szene()).befehl).toBe("erzeuger.quaderbau.quaderbau");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  schreiben("plugin.js", code(1, true)); // für die folgenden Tests: wie vorher (mit „rand“)
  await expect(s.seite.locator(".meldung2")).toContainText("„Quaderbau“ neu geladen");
});

test("Kaputtes plugin.json: der Grund steht in der Konsole; repariert lädt es wieder", async () => {
  schreiben("plugin.json", "{ kaputt");
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+,");
  await s.seite.getByTestId("einst-bereich-plugins").click();
  await expect(s.seite.getByTestId("plugin-quaderbau")).toHaveAttribute("data-zustand", "kaputt");
  await s.seite.getByTestId("plugin-konsole-knopf-quaderbau").click();
  await expect(s.seite.getByTestId("plugin-konsole-quaderbau")).toContainText("Nicht lesbar: plugin.json ist kein gültiges JSON");
  schreiben("plugin.json", MANIFEST);
  await expect(s.seite.getByTestId("plugin-quaderbau")).toHaveAttribute("data-zustand", "an");
  await s.seite.keyboard.press("Escape");
});

test("Ein neu hineingelegter Plugin-Ordner steht gleich im Katalog", async () => {
  mkdirSync(join(ordner, "neuling"));
  writeFileSync(join(ordner, "neuling", "plugin.js"), code(1).replaceAll("quaderbau", "neuling").replaceAll("Quaderbau", "Neuling"));
  writeFileSync(join(ordner, "neuling", "plugin.json"), JSON.stringify({ id: "neuling", name: "Neuling", version: "1.0.0", api: 1 }));
  await expect(s.seite.locator(".meldung2")).toContainText("„Neuling“ geladen – steht im Katalog");
  await expect.poll(() => verbunden("neuling")).toBe(true);
});

test("Einstellungen → Plugins: Neues Plugin aus der Vorlage baut sofort; Kopie zum Ändern läuft neben dem Original; Teilen …; Code", async () => {
  type Haken = { gezeigt: string[]; speichern: string | null };
  const haken = () => s.app.evaluate(({ app }) => ({ ...(app as unknown as { formwerkPlugins: Haken }).formwerkPlugins }));
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+,");
  await s.seite.getByTestId("einst-bereich-plugins").click();
  // Neues Plugin: Name eintippen, Enter → Ordner aus der Vorlage, geladen, plugin.js gezeigt
  await s.seite.getByTestId("plugin-neu").click();
  await s.seite.getByTestId("plugin-neu-name").fill("Meine Kiste");
  await s.seite.getByTestId("plugin-neu-name").press("Enter");
  await expect(s.seite.getByTestId("plugin-meine-kiste")).toHaveAttribute("data-zustand", "an");
  await expect.poll(() => verbunden("meine-kiste")).toBe(true);
  expect(readFileSync(join(ordner, "meine-kiste", "plugin.js"), "utf8")).toMatch(/^\/\/ @ts-check/);
  expect(existsSync(join(ordner, "formwerk.d.ts"))).toBe(true);
  await expect.poll(async () => (await haken()).gezeigt.at(-1)).toBe(join(ordner, "meine-kiste", "plugin.js"));
  // Kopie zum Ändern der Vase: eigene Kennung, läuft neben dem Original
  await s.seite.getByTestId("plugin-kopie-vase").click();
  await expect(s.seite.getByTestId("plugin-vase-kopie")).toHaveAttribute("data-zustand", "an");
  await expect.poll(() => verbunden("vase-kopie")).toBe(true);
  expect(await verbunden("vase")).toBe(true);
  await expect(s.seite.getByTestId("plugin-vase-kopie")).toContainText("Vase (Kopie)");
  // Teilen …: als .fwplugin gespeichert (Testhaken statt Dialog)
  const ziel = join(d, "meine-kiste.fwplugin");
  await s.app.evaluate(({ app }, p) => void ((app as unknown as { formwerkPlugins: Haken }).formwerkPlugins.speichern = p), ziel);
  await s.seite.getByTestId("plugin-teilen-meine-kiste").click();
  await expect(s.seite.locator(".meldung2")).toContainText("„Meine Kiste“ gespeichert");
  expect(Object.keys(unzipSync(readFileSync(ziel))).sort()).toEqual(["meine-kiste/plugin.js", "meine-kiste/plugin.json"]);
  // Code: plugin.js im Dateimanager
  await s.seite.getByTestId("plugin-code-meine-kiste").click();
  await expect.poll(async () => (await haken()).gezeigt.at(-1)).toBe(join(ordner, "meine-kiste", "plugin.js"));
  await s.seite.keyboard.press("Escape");
  // Beide neuen Erzeuger bauen: die Vorlage einen Quader 40 × 30 × 20, die Kopie eine Vase wie das Original
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("Meine Kiste");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.meineKiste.teil");
  await ruhig();
  const id = await fertig();
  expect(await volumen(id)).toBeCloseTo(40 * 30 * 20, 3);
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("Vase (Kopie)");
  await expect(s.seite.getByTestId("befehlssuche")).toContainText("Vase · Vase (Kopie)"); // im Katalog nie zweimal „Vase“
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.vaseKopie.vase");
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
});
