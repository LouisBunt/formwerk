// Willkommensschritt beim allerersten Start (src/app/ui/Willkommen.tsx): statt Einführung, Erstwahl und Startfenster
// fragt ein Fenster „Ich bin neu“ oder „Ich kenne CAD“. Neu = Anordnung Geführt und Maus „Einfach“; CAD = Werkstatt wie
// gewohnt; nur nach „Ich bin neu“ beginnt die Übung „Dein erstes Teil“. Die mitgelieferten Plugins sind in beiden
// Fällen an (nur bei CAD mit Meldung). Im Testmodus nur mit
// FORMWERK_WILLKOMMEN=1 – ohne den Schalter kommt wie bisher die Erstwahl (e2e/erstwahl.spec.ts).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

const SCHALTER = { FORMWERK_WILLKOMMEN: "1", FORMWERK_ERSTWAHL: "1" };
const MITGELIEFERT = ["cosplay", "deko", "drehknopf", "gridfinity", "kabelclip", "lochwand", "stapelboxen", "vase"];

// Je Fall ein frischer Nutzerordner, der über einen Neustart bleibt
async function mitOrdner(f: (nutzer: string) => Promise<void>) {
  const d = mkdtempSync(join(tmpdir(), "formwerk-e2e-willkommen-"));
  const nutzer = join(d, "nutzer");
  mkdirSync(nutzer);
  try {
    await f(nutzer);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}
const gespeichert = (s: Sitzung) => s.seite.evaluate(() => JSON.parse(localStorage.getItem("formwerk.einstellungen") ?? "{}")) as Promise<{ maus?: string; willkommen?: boolean; einfuehrung?: boolean }>;
const pluginsDatei = (nutzer: string) => JSON.parse(readFileSync(join(nutzer, "plugins.json"), "utf8")) as { aus: string[]; gesehen: string[] };
const anordnung = (s: Sitzung) => s.seite.locator(".app2").getAttribute("data-anordnung");
// Der Start der Plugins ist durch und die Oberfläche ruht
async function startDurch(s: Sitzung) {
  await s.seite.evaluate(() => window.__fwZelle!.gestartet());
  await fw(s.seite, (f) => f.untaetig());
}

test("Willkommen „Ich bin neu“: nur dieses Fenster, modal; danach Geführt, Maus „Einfach“, Plugins still an; beim nächsten Start nicht wieder", async () => {
  await mitOrdner(async (nutzer) => {
    let s = await appStarten({ ordner: nutzer, env: SCHALTER });
    try {
      const fenster = s.seite.getByTestId("willkommen");
      await expect(fenster).toBeVisible();
      await expect(fenster).toContainText("Willkommen bei Formwerk");
      await expect(s.seite.getByTestId("erstwahl")).toHaveCount(0);
      await expect(s.seite.getByTestId("tour")).toHaveCount(0);
      await expect(s.seite.getByTestId("startfenster")).toHaveCount(0);
      // Fokus anfangs auf „Ich bin neu“, Tab wechselt zwischen den beiden Knöpfen und bleibt im Fenster
      await expect(s.seite.getByTestId("willkommen-neu")).toBeFocused();
      await s.seite.keyboard.press("Tab");
      await expect(s.seite.getByTestId("willkommen-cad")).toBeFocused();
      await s.seite.keyboard.press("Tab");
      await expect(s.seite.getByTestId("willkommen-neu")).toBeFocused();
      await s.seite.keyboard.press("Shift+Tab");
      await expect(s.seite.getByTestId("willkommen-cad")).toBeFocused();
      await s.seite.keyboard.press("Shift+Tab");
      // Esc, Klick daneben und globale Kürzel tun nichts
      await s.seite.keyboard.press("Escape");
      await expect(fenster).toBeVisible();
      await s.seite.mouse.click(8, 300);
      await expect(fenster).toBeVisible();
      await s.seite.keyboard.press("Control+,");
      await expect(s.seite.getByTestId("einstellungen")).toHaveCount(0);
      await expect(fenster).toBeVisible();
      // Enter auf dem Fokus wählt „Ich bin neu“
      await s.seite.getByTestId("willkommen-neu").focus();
      await s.seite.keyboard.press("Enter");
      await expect(fenster).toHaveCount(0);
      await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
      await expect(s.seite.getByTestId("uebung")).toBeVisible(); // die Übung „Dein erstes Teil“ beginnt
      await expect.poll(async () => (await gespeichert(s)).maus).toBe("einfach");
      const e = await gespeichert(s);
      expect(e.willkommen).toBe(false);
      expect(e.einfuehrung).toBe(false);
      await expect.poll(() => { try { return [...pluginsDatei(nutzer).gesehen].sort(); } catch { return null; } }).toEqual(MITGELIEFERT);
      expect(pluginsDatei(nutzer).aus).toEqual([]);
      await startDurch(s);
      await expect(s.seite.locator(".meldung2", { hasText: "änderbar unter" })).toHaveCount(0);
      await expect(s.seite.getByTestId("erstwahl")).toHaveCount(0);
    } finally {
      await s.beenden();
    }
    // Zweiter Start: kein Willkommen, keine Erstwahl, weiter Geführt
    s = await appStarten({ ordner: nutzer, env: SCHALTER });
    try {
      await startDurch(s);
      await expect(s.seite.getByTestId("willkommen")).toHaveCount(0);
      await expect(s.seite.getByTestId("erstwahl")).toHaveCount(0);
      expect(await anordnung(s)).toBe("gefuehrt");
      await expect(s.seite.getByTestId("uebung")).toHaveCount(0); // die Übung merkt sich nichts über den Neustart hinaus
    } finally {
      await s.beenden();
    }
  });
});

test("Willkommen „Ich kenne CAD“: Werkstatt wie gewohnt, Maus „Formwerk“, Plugins an mit Meldung; die Leertaste sucht", async () => {
  await mitOrdner(async (nutzer) => {
    const s = await appStarten({ ordner: nutzer, env: SCHALTER });
    try {
      await expect(s.seite.getByTestId("willkommen")).toBeVisible();
      await s.seite.getByTestId("willkommen-cad").click();
      await expect(s.seite.getByTestId("willkommen")).toHaveCount(0);
      await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkstatt");
      await expect(s.seite.getByTestId("uebung")).toHaveCount(0); // keine Übung ohne Wunsch
      await expect(s.seite.locator(".meldung2")).toContainText("änderbar unter Einstellungen → Plugins");
      const e = await gespeichert(s);
      expect(e.maus).toBe("formwerk");
      expect(e.willkommen).toBe(false);
      await expect.poll(() => { try { return [...pluginsDatei(nutzer).gesehen].sort(); } catch { return null; } }).toEqual(MITGELIEFERT);
      expect(pluginsDatei(nutzer).aus).toEqual([]);
      await expect(s.seite.getByTestId("erstwahl")).toHaveCount(0);
      // Werkstatt-Schutz: die Tasten sind die gewohnten
      await startDurch(s);
      await s.seite.mouse.move(700, 500);
      await s.seite.keyboard.press("Space");
      await expect(s.seite.getByTestId("befehlssuche")).toBeVisible();
      await s.seite.keyboard.press("Escape");
    } finally {
      await s.beenden();
    }
  });
});

test("Willkommen und Fernsteuerung: ein arbeitender Client lässt das Fenster weichen, ohne dass etwas gewählt oder gespeichert wird", async () => {
  test.setTimeout(120_000);
  await mitOrdner(async (nutzer) => {
    const socket = join(nutzer, "fern.sock");
    const s = await appStarten({ ordner: nutzer, env: { ...SCHALTER, FORMWERK_FERN_SOCKET: socket, FORMWERK_FERN_KENNUNG: `e2e-willkommen-${process.pid}` } });
    let verbindung: ReturnType<typeof createConnection> | null = null;
    try {
      await expect(s.seite.getByTestId("willkommen")).toBeVisible();
      await expect.poll(() => existsSync(socket), { timeout: 20_000 }).toBe(true);
      verbindung = createConnection(socket);
      verbindung.setEncoding("utf8");
      const antworten = new Map<number, (r: { result?: { bereit?: boolean; status?: string }; error?: unknown }) => void>();
      let rest = "";
      verbindung.on("data", (t: string) => {
        rest += t;
        for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) {
          const zeile = rest.slice(0, i);
          rest = rest.slice(i + 1);
          if (!zeile.trim()) continue;
          const n = JSON.parse(zeile) as { id?: number };
          if (typeof n.id === "number") antworten.get(n.id)?.(n as never);
        }
      });
      let nr = 0;
      const rufen = (method: string, params: unknown) =>
        new Promise<{ result?: { bereit?: boolean; status?: string }; error?: unknown }>((ok) => {
          const id = ++nr;
          antworten.set(id, ok);
          verbindung!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
        });
      await expect
        .poll(async () => (await rufen("hallo", { client: "e2e", version: "e2e", protokoll: 3, cwd: nutzer })).result?.bereit, { timeout: 45_000 })
        .toBe(true);
      // Der Client baut einen Quader: das Fenster ist weg, der Nutzer kann die Leiste bedienen
      const r = await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "60 40", "5"] });
      expect(r.result?.status, JSON.stringify(r)).toBe("fertig");
      await expect(s.seite.getByTestId("willkommen")).toHaveCount(0);
      expect(((await fw(s.seite, (f) => f.szene())) as { objekte: unknown[] }).objekte).toHaveLength(1);
      // Es wurde nichts gewählt: nichts gespeichert, Werkstatt bleibt, der Schritt kommt beim nächsten Start wieder
      expect(await anordnung(s)).not.toBe("gefuehrt");
      expect((await gespeichert(s)).willkommen).not.toBe(false);
    } finally {
      verbindung?.destroy();
      await s.beenden();
    }
  });
});

test("Willkommen ohne Schalter im Testmodus: kein Willkommensschritt, die Erstwahl kommt wie bisher", async () => {
  await mitOrdner(async (nutzer) => {
    const s = await appStarten({ ordner: nutzer, env: { FORMWERK_ERSTWAHL: "1" } });
    try {
      await expect(s.seite.getByTestId("erstwahl")).toBeVisible();
      await expect(s.seite.getByTestId("willkommen")).toHaveCount(0);
    } finally {
      await s.beenden();
    }
  });
});

test("Normaler Start in „Geführt“: ein Klick auf „Quader“, solange die Berechnung noch startet, geht nicht verloren", async () => {
  await mitOrdner(async (nutzer) => {
    let s = await appStarten({ ordner: nutzer, env: SCHALTER });
    try {
      await s.seite.getByTestId("willkommen-neu").click();
      await startDurch(s);
    } finally {
      await s.beenden();
    }
    s = await appStarten({ ordner: nutzer, env: SCHALTER });
    try {
      await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
      await s.seite.getByTestId("fertig-koerper.quader").click(); // sofort, ohne auf den Start zu warten
      await expect.poll(async () => ((await fw(s.seite, (f) => f.szene())) as { befehl: string | null }).befehl, { timeout: 20_000 }).toBe("koerper.quader");
    } finally {
      await s.beenden();
    }
  });
});
