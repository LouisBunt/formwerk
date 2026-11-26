// Absturz und Wiederherstellung gegen das echte Electron: ein Körper, der Autosave schreibt ihn,
// der Hauptprozess wird hart beendet (kill -9). Der nächste Start bietet die Sicherung an – sie liegt dann als wartende
// Wiederherstellung beiseite (userData/autosave-vorher/1). Während die Frage offen ist, läuft in der neuen Sitzung ein
// Autosave ab: er landet daneben (userData/autosave) und lässt die wartende bitgleich liegen. „Wiederherstellen“
// bringt den Körper zurück (ein Objekt, 20 · 20 · 10 mm³) und macht die Sicherung zum Autosave der laufenden Sitzung;
// deren eigener Autosave wird dabei beiseitegelegt (autosave-vorher/2) und als „beiseitegelegt“ angeboten.
// Welcher Körper in welcher Sicherung steckt, prüft die Hülle ihres Netzes (3D/3dmodel.model) – die Objektzahl allein
// unterschiede den 20 · 20 · 10-Quader nicht vom 30er-Würfel der zweiten Sitzung. Offene Sitzungen beendet afterEach,
// auch wenn eine Prüfung scheitert.
// Die Ablage selbst prüfen scripts/hauptprozess-test.mjs und scripts/rahmen-ui-test.tsx, das atomare Schreiben
// scripts/atomar-test.mjs; hier geht es um das Zusammenspiel mit dem echten Hauptprozess.
import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { appStarten, fw, type Sitzung } from "./app.ts";

const ordner: string[] = [];
const neuerOrdner = () => (ordner.push(mkdtempSync(join(tmpdir(), "formwerk-e2e-absturz-"))), ordner.at(-1)!);
// Laufende Sitzungen: afterEach beendet, was noch offen ist – auch nach einem Fehlschlag mitten im Test
const offen = new Set<Sitzung>();
test.afterEach(async () => {
  for (const s of offen) await s.beenden().catch(() => {});
  offen.clear();
});
test.afterAll(() => {
  for (const o of ordner) rmSync(o, { recursive: true, force: true });
});

type Obj = { id: string; art: string; handle: number | null };
type Szene = { objekte: Obj[]; befehl: string | null; hinweis: string | null };
const szene = (seite: Page) => fw(seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = (seite: Page) => fw(seite, (f) => f.untaetig());
const lebt = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code === "EPERM";
  }
};
const volumen = (seite: Page, h: number) => seite.evaluate(async (h) => (await window.__fw!.kern!.anfrage("info", { handle: h })).volumen, h);

async function starten(o: string): Promise<Sitzung> {
  const s = await appStarten({ ordner: o });
  offen.add(s);
  await s.seite.waitForFunction(() => !!window.__fw?.kern, null, { timeout: 30_000 });
  await ruhig(s.seite);
  return s;
}

// Quader b × t × h mit einer Ecke im Ursprung: Leertaste, „quader“, dann die Felder tippen (wie e2e/rahmen.spec.ts)
async function quader(seite: Page, b: number, t: number, h: number) {
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("Space");
  await seite.keyboard.type("quader");
  await seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene(seite)).befehl).toBe("koerper.quader");
  for (const [werte, weiter] of [[["0", "0"], "Gegenecke"], [[String(b), String(t)], "Höhe"], [[String(h)], ""]] as const) {
    for (const [i, w] of werte.entries()) {
      if (i) await seite.keyboard.press("Tab");
      await seite.keyboard.type(w);
    }
    await seite.keyboard.press("Enter");
    if (weiter) await expect.poll(async () => (await szene(seite)).hinweis ?? "").toContain(weiter);
  }
  await ruhig(seite);
}

// Objekte in einer Sicherungsdatei (Metadata/formwerk.json des 3MF)
const objekteIn = (datei: string) => (JSON.parse(strFromU8(unzipSync(new Uint8Array(readFileSync(datei)))["Metadata/formwerk.json"])) as { objekte: unknown[] }).objekte.length;
// Hülle aller Netze einer Sicherungsdatei (3D/3dmodel.model, das Slicer-Netz im Projekt) – Kantenlängen in mm
function huelle(datei: string): number[] {
  const xml = strFromU8(unzipSync(new Uint8Array(readFileSync(datei)))["3D/3dmodel.model"]);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const m of xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g))
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], Number(m[i + 1]));
      max[i] = Math.max(max[i], Number(m[i + 1]));
    }
  return [0, 1, 2].map((i) => Math.round((max[i] - min[i]) * 1000) / 1000);
}

test("kill -9 des Hauptprozesses: der Autosave wird beim nächsten Start angeboten, ein Autosave der neuen Sitzung ersetzt ihn nicht, Wiederherstellen bringt den Körper zurück", async () => {
  test.setTimeout(360_000);
  const o = neuerOrdner();
  const laufend = join(o, "autosave", "projekt.3mf");
  const wartend = join(o, "autosave-vorher", "1", "projekt.3mf");

  // ── Sitzung 1: Autosave alle 30 s (das kürzeste Intervall), ein Quader 20 × 20 × 10, ungespeichert ──
  let s = await starten(o);
  await s.seite.mouse.click(700, 500); // in die Ansicht (wie e2e/rahmen.spec.ts)
  await s.seite.keyboard.press("Control+,");
  await expect(s.seite.getByTestId("einstellungen")).toBeVisible();
  await s.seite.getByTestId("einst-autosaveMinuten").fill("0,5");
  await s.seite.getByTestId("einstellungen-zu").click();
  await expect(s.seite.getByTestId("einstellungen")).toHaveCount(0);
  await quader(s.seite, 20, 20, 10);
  expect((await szene(s.seite)).objekte.filter((x) => x.art === "koerper")).toHaveLength(1);
  // Der Autosave schreibt erst das Projekt, dann die Angaben – beides abwarten
  await expect.poll(() => existsSync(laufend) && existsSync(join(o, "autosave", "info.json")), { timeout: 120_000, intervals: [1000] }).toBe(true);
  expect(objekteIn(laufend)).toBe(1);
  expect(huelle(laufend)).toEqual([20, 20, 10]);
  const sicherung = readFileSync(laufend);

  // ── Absturz: Hauptprozess (und mit ihm Kern-Host und Oberfläche) hart beenden ──
  const { haupt, kern } = await s.app.evaluate(({ app }) => ({ haupt: process.pid, kern: (app as unknown as { formwerkKern?: { pid?: number } }).formwerkKern?.pid ?? null }));
  offen.delete(s); // hart beendet – nichts mehr zu schließen
  process.kill(haupt, "SIGKILL");
  await expect.poll(() => lebt(haupt) || (kern !== null && lebt(kern)), { timeout: 15_000 }).toBe(false);
  expect(readFileSync(laufend).equals(sicherung), "der Autosave hat den Absturz unversehrt überstanden").toBe(true);

  // ── Sitzung 2: die Sicherung wartet (beiseitegelegt) und wird angeboten ──
  s = await starten(o);
  await expect.poll(() => existsSync(wartend), { timeout: 15_000 }).toBe(true);
  expect(readFileSync(wartend).equals(sicherung)).toBe(true);
  expect(existsSync(join(o, "autosave"))).toBe(false);
  // Im Testmodus öffnet sich das Startfenster nicht von selbst – Datei → Neu (Strg+N) zeigt es samt Angebot
  await s.seite.mouse.click(700, 500); // in die Ansicht (wie e2e/rahmen.spec.ts)
  await s.seite.keyboard.press("Control+n");
  await expect(s.seite.getByTestId("start-wiederherstellen")).toBeVisible();
  await expect(s.seite.getByTestId("start-wiederherstellen")).toContainText("1 Objekte");
  await expect(s.seite.getByTestId("start-wieder-unvollstaendig")).toHaveCount(0);
  await s.seite.keyboard.press("Escape"); // leere Szene, die Frage bleibt offen
  await expect(s.seite.getByTestId("startfenster")).toHaveCount(0);

  // Weiterarbeiten, ohne zu entscheiden: ein zweiter Körper, das Autosave-Intervall läuft ab
  await quader(s.seite, 30, 30, 30);
  await expect.poll(() => existsSync(laufend) && existsSync(join(o, "autosave", "info.json")), { timeout: 120_000, intervals: [1000] }).toBe(true);
  expect(objekteIn(laufend)).toBe(1);
  expect(huelle(laufend), "der Autosave der neuen Sitzung trägt ihren Würfel").toEqual([30, 30, 30]);
  expect(readFileSync(wartend).equals(sicherung), "der neue Autosave hat die wartende Wiederherstellung nicht ersetzt").toBe(true);
  expect(huelle(wartend)).toEqual([20, 20, 10]);

  // Die Wiederherstellung gibt es noch – und sie stellt den Körper der ersten Sitzung her
  await s.seite.mouse.click(700, 500); // in die Ansicht (wie e2e/rahmen.spec.ts)
  await s.seite.keyboard.press("Control+n");
  await expect(s.seite.getByTestId("start-wiederherstellen")).toBeVisible();
  await s.seite.getByTestId("start-wiederherstellen").getByRole("button", { name: "Wiederherstellen" }).click();
  await expect(s.seite.getByTestId("nachfrage")).toBeVisible(); // der Würfel ist ungespeichert
  await s.seite.getByTestId("nachfrage-verwerfen").click();
  await expect(s.seite.getByTestId("startfenster")).toHaveCount(0);
  await ruhig(s.seite);
  const koerper = (await szene(s.seite)).objekte.filter((x) => x.art === "koerper");
  expect(koerper).toHaveLength(1);
  expect(await volumen(s.seite, koerper[0].handle!)).toBeCloseTo(20 * 20 * 10, 6);
  await expect(s.seite.getByTestId("projektname")).toContainText("●"); // wiederhergestellt heißt: noch nicht gespeichert
  // Entschieden: die Sicherung ist jetzt der Autosave der laufenden Sitzung – mit dem Quader der ersten Sitzung, nicht
  // dem Würfel der zweiten (ein Autosave des wiederhergestellten Stands schriebe dieselbe Hülle). Der Autosave der
  // zweiten Sitzung (der Würfel) wird dabei nicht gelöscht, sondern beiseitegelegt: er wartet jetzt selbst
  const beiseite = join(o, "autosave-vorher", "2", "projekt.3mf");
  await expect.poll(() => existsSync(beiseite) && !existsSync(wartend), { timeout: 15_000 }).toBe(true);
  expect(huelle(beiseite), "beiseitegelegt ist der Würfel der zweiten Sitzung").toEqual([30, 30, 30]);
  expect(objekteIn(laufend)).toBe(1);
  expect(huelle(laufend)).toEqual([20, 20, 10]);
  // Das Startfenster bietet ihn als beiseitegelegt an; Verwerfen räumt genau ihn weg – danach wartet nichts mehr
  await s.seite.mouse.click(700, 500); // in die Ansicht (wie e2e/rahmen.spec.ts)
  await s.seite.keyboard.press("Control+n");
  await expect(s.seite.getByTestId("start-wiederherstellen")).toContainText("Beim Wiederherstellen beiseitegelegt");
  await s.seite.getByTestId("start-wiederherstellen").getByRole("button", { name: "Verwerfen" }).click();
  await expect.poll(() => existsSync(join(o, "autosave-vorher")), { timeout: 15_000 }).toBe(false);
  expect(huelle(laufend), "der Autosave der laufenden Sitzung bleibt der wiederhergestellte Quader").toEqual([20, 20, 10]);
  await expect(s.seite.getByTestId("start-wiederherstellen")).toHaveCount(0);
  await s.seite.keyboard.press("Escape");
  await expect(s.seite.getByTestId("startfenster")).toHaveCount(0);
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+n");
  await expect(s.seite.getByTestId("startfenster")).toBeVisible();
  await expect(s.seite.getByTestId("start-wiederherstellen")).toHaveCount(0);
  offen.delete(s);
  await s.beenden();
});
