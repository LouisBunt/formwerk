// Messung (keine Prüfung im üblichen Lauf): Speicher, Startzeit und Prozesse der Zell-Plugins (Arbeitsspeicher je Zelle,
// siehe docs/plugins.md#grenzen; mitgeliefert sind sechs Zell-Plugins, sie teilen sich einen Zellen-Prozess, selbst
// geholte bleiben je Plugin getrennt). Startet die App einmal,
// wartet, bis alle mitgelieferten Zellen verbunden sind, und schreibt die Zeit bis „alle verbunden“, je Prozess den
// Arbeitsspeicher (app.getAppMetrics) und je Zellen-Prozess seine Rahmen (webContents.mainFrame.framesInSubtree) in die
// Ausgabe. Danach zwei selbst geholte Zellen (eine mit der Id „mitgeliefert“). Prüft, was nur Chromium zeigt: alle
// mitgelieferten in genau einem Prozess, getrennt vom Hauptfenster; jede selbst geholte in einem eigenen.
// Nur mit FORMWERK_MESSUNG=1 (sonst übersprungen).
//   FORMWERK_MESSUNG=1 npx playwright test -c e2e/playwright.config.ts e2e/messung-plugins.spec.ts
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { appStarten, type Sitzung } from "./app.ts";

const PLUGINS = fileURLToPath(new URL("../plugins", import.meta.url));
const ids = readdirSync(PLUGINS).filter((d) => existsSync(join(PLUGINS, d, "plugin.json"))).sort();
// Wie src/plugins/wirt.ts GEMEINSAMER_HOST
const GEMEINSAM = "app://zelle--mitgeliefert/zelle.html";
const FREMD = ["fremd-probe", "mitgeliefert"];
// Datenweg-Probe im gemeinsamen Host: der Empfänger lauscht auf einem BroadcastChannel (und schickt sich selbst etwas –
// die Gegenprobe, dass der Kanal überhaupt trägt), der Sender schickt auf demselben Namen. Ankommen dürfen nur die eigenen Nachrichten.
const EMPFAENGER = `export default function (fw) {
  const angekommen = [];
  let kanal = "offen";
  let bestaetigen = () => {};
  try {
    new BroadcastChannel("fw-datenweg").onmessage = (e) => angekommen.push(String(e.data));
    const sender = new BroadcastChannel("fw-datenweg");
    sender.postMessage("selbst");
    bestaetigen = () => sender.postMessage("bestaetigt");
  } catch (e) { kanal = "wirft " + (e && e.name); }
  fw.erzeuger({ art: "probe", version: 1, name: "Probe", parameter: {}, plan(p) {
    if (p.bestaetigen) bestaetigen();
    return { plan: { kanal, angekommen: [...angekommen] } };
  }, bauen() { throw new Error("nein"); } });
}`;
const SENDER = `export default function (fw) {
  fw.erzeuger({ art: "probe", version: 1, name: "Probe", parameter: {}, plan() {
    let kanal = "gesendet";
    try { new BroadcastChannel("fw-datenweg").postMessage("fremd"); } catch (e) { kanal = "wirft " + (e && e.name); }
    return { plan: { kanal } };
  }, bauen() { throw new Error("nein"); } });
}`;

test.skip(process.env.FORMWERK_MESSUNG !== "1", "nur mit FORMWERK_MESSUNG=1");

interface Rahmen {
  name: string;
  url: string;
  pid: number;
  haupt: boolean;
}
interface Metrik {
  pid: number;
  typ: string;
  name: string;
  kb: number;
}

// Alle Rahmen des Hauptfensters mit ihrem Betriebssystem-Prozess und alle Prozesse mit ihrem Arbeitsspeicher
async function lage(s: Sitzung): Promise<{ rahmen: Rahmen[]; metriken: Metrik[] }> {
  const rahmen = await s.app.evaluate(({ BrowserWindow }) => {
    const haupt = BrowserWindow.getAllWindows()[0].webContents.mainFrame;
    return haupt.framesInSubtree.map((f) => ({ name: f.name, url: f.url, pid: f.osProcessId, haupt: f.parent === null }));
  });
  const metriken = await s.app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, typ: m.type, name: m.name ?? "", kb: m.memory.workingSetSize })));
  return { rahmen, metriken };
}
const mb = (kb: number) => Math.round(kb / 1024);

test("Messung: Speicher, Startzeit und Prozesse aller mitgelieferten Zell-Plugins", async () => {
  const t0 = Date.now();
  const s = await appStarten();
  try {
    expect(ids.length).toBeGreaterThan(0);
    await expect
      .poll(() => s.seite.evaluate((ids) => ids.every((id) => !!window.__fwZelle!.zustand(id)?.verbunden), ids), { timeout: 60_000 })
      .toBe(true);
    const bereit = Date.now() - t0;
    await s.seite.waitForTimeout(3000); // Zweck: Speichermessung im Leerlauf – der Nachlauf des Starts (Zellen laden, Zwischenspeicher füllen) soll vorbei sein, ein beobachtbares Ende gibt es nicht.
    const { rahmen, metriken } = await lage(s);
    const summe = (f: (m: Metrik) => boolean) => metriken.filter(f).reduce((a, m) => a + m.kb, 0);
    const renderer = metriken.filter((m) => m.typ === "Tab");
    const haupt = rahmen.find((r) => r.haupt)!;
    const zellen = ids.map((id) => rahmen.find((r) => r.name === `zelle-${id}`));
    const zellenPids = [...new Set(zellen.map((r) => r?.pid ?? -1))];
    console.log(`MESSUNG Zellen: ${ids.length} (${ids.join(", ")}) · alle verbunden nach ${bereit} ms`);
    console.log(`MESSUNG Prozesse: ${metriken.length} · Renderer: ${renderer.length} · gesamt ${mb(summe(() => true))} MB`);
    console.log(`MESSUNG Zellen-Prozesse: ${zellenPids.length} · zusammen ${mb(summe((m) => zellenPids.includes(m.pid)))} MB · Hauptfenster ${mb(summe((m) => m.pid === haupt.pid))} MB`);
    for (const pid of zellenPids) console.log(`MESSUNG Zellen-Prozess ${pid}: ${mb(summe((m) => m.pid === pid))} MB · ${rahmen.filter((r) => r.pid === pid && !r.haupt).map((r) => r.name).join(", ")}`);
    for (const m of [...metriken].sort((a, b) => b.kb - a.kb)) console.log(`MESSUNG ${m.typ.padEnd(8)} ${m.name.padEnd(24)} ${mb(m.kb)} MB`);

    // Erwartung: jede mitgelieferte Zelle in ihrem eigenen Rahmen auf dem gemeinsamen Host, alle in genau
    // einem Prozess, der nicht der des Hauptfensters ist
    expect(zellen.every(Boolean), "je mitgeliefertem Plugin ein Rahmen").toBe(true);
    expect(zellen.map((r) => r!.url)).toEqual(ids.map(() => GEMEINSAM));
    expect(zellenPids).toHaveLength(1);
    expect(zellenPids[0]).not.toBe(haupt.pid);

    // Selbst geholte (wie aus ~/Formwerk/Plugins, ohne „mitgeliefert“) – eine davon mit der Id „mitgeliefert“: jede auf
    // ihrem eigenen Host, in ihrem eigenen Prozess
    for (const id of FREMD) {
      const fehler = await s.seite.evaluate(async (id) => {
        try {
          await window.__fwZelle!.starten({ id, name: id, code: "export default function () {}" });
          return null;
        } catch (e) {
          return String((e as Error)?.message ?? e);
        }
      }, id);
      expect(fehler, id).toBeNull();
    }
    const danach = await lage(s);
    const fremd = FREMD.map((id) => danach.rahmen.find((r) => r.name === `zelle-${id}`));
    for (const [i, r] of fremd.entries()) console.log(`MESSUNG selbst geholt ${FREMD[i]}: ${r?.url} · Prozess ${r?.pid} · ${mb(danach.metriken.filter((m) => m.pid === r?.pid).reduce((a, m) => a + m.kb, 0))} MB`);
    expect(fremd.map((r) => r?.url)).toEqual(FREMD.map((id) => `app://zelle-${id}/zelle.html`));
    const gemeinsam = danach.rahmen.find((r) => r.name === `zelle-${ids[0]}`)!.pid;
    expect(new Set([haupt.pid, gemeinsam, ...fremd.map((r) => r!.pid)]).size, "Hauptfenster, gemeinsame Zelle und je selbst geholtem ein Prozess").toBe(2 + FREMD.length);
    for (const id of FREMD) await s.seite.evaluate((id) => window.__fwZelle!.beenden(id), id);

    // Kein Datenweg zwischen zwei Plugins im gemeinsamen Prozess: jedes Dokument hat seine eigene undurchsichtige
    // Herkunft, ein BroadcastChannel reicht also nicht hinüber (nur Testmodus: mitgeliefert über die Test-Schnittstelle)
    const probe = (id: string, code: string) =>
      s.seite.evaluate(async ({ id, code }) => {
        await window.__fwZelle!.starten({ id, name: id, code, mitgeliefert: true });
      }, { id, code });
    const plan = (id: string, parameter: Record<string, unknown> = {}) => s.seite.evaluate(({ id, parameter }) => window.__fwZelle!.plan(id, "probe", parameter), { id, parameter });
    await probe("probe-empfaenger", EMPFAENGER);
    await probe("probe-sender", SENDER);
    const pids = (await lage(s)).rahmen.filter((r) => r.name === "zelle-probe-empfaenger" || r.name === "zelle-probe-sender").map((r) => [r.url, r.pid]);
    expect(pids, "beide Proben im gemeinsamen Prozess").toEqual([[GEMEINSAM, gemeinsam], [GEMEINSAM, gemeinsam]]);
    const gesendet = (await plan("probe-sender")).plan as { kanal: string };
    // Die eigene Bestätigung wird erst nach der fremden Nachricht gesendet.
    await plan("probe-empfaenger", { bestaetigen: true });
    await expect.poll(async () => {
      const p = (await plan("probe-empfaenger")).plan as { kanal: string; angekommen: string[] };
      return p.kanal !== "offen" || p.angekommen.includes("bestaetigt");
    }).toBe(true);
    const empfangen = (await plan("probe-empfaenger")).plan as { kanal: string; angekommen: string[] };
    console.log(`MESSUNG Datenweg: Sender ${gesendet.kanal} · Empfänger ${empfangen.kanal}, angekommen [${empfangen.angekommen.join(", ")}]`);
    // Die Probe muss tragen: entweder gibt es den Kanal nicht (wirft), oder die eigene Nachricht kam an – sonst bewiese
    // ein fehlendes „fremd“ nichts
    if (empfangen.kanal === "offen") expect(empfangen.angekommen, "der Kanal trägt (eigene Nachricht)").toContain("selbst");
    else expect(empfangen.kanal, "Kanal nicht verfügbar").toMatch(/^wirft /);
    expect(empfangen.angekommen, "nichts vom anderen Plugin").not.toContain("fremd");
    for (const id of ["probe-empfaenger", "probe-sender"]) await s.seite.evaluate((id) => window.__fwZelle!.beenden(id), id);
  } finally {
    await s.beenden();
  }
});
