// Startet Formwerk für einen Test: frischer Nutzerordner, Testmodus, Software-WebGL, kein sichtbares Fenster.
import { _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestSchnittstelle } from "../src/diagnose/testschnittstelle.ts";

export interface Sitzung {
  app: ElectronApplication;
  seite: Page;
  beenden(): Promise<void>;
}

const sichtbar = process.env.FORMWERK_E2E_SICHTBAR === "1"; // zum Zuschauen: echtes Fenster

// `ordner`: eigener Nutzerordner, der beim Beenden bleibt – für „nach dem Neustart“ (e2e/hilfe.spec.ts); der Test räumt ihn auf
// `env`: zusätzliche Umgebung (z. B. FORMWERK_PLUGINS für einen eigenen Plugin-Ordner)
export async function appStarten(opts: { ordner?: string; env?: Record<string, string> } = {}): Promise<Sitzung> {
  const ordner = opts.ordner ?? mkdtempSync(join(tmpdir(), "formwerk-e2e-"));
  const args = [".", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
  if (!sichtbar) args.push("--ozone-platform=headless");
  const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: ordner };
  delete env.VITE_DEV_SERVER_URL; // immer den Build (dist/) testen
  delete env.FORMWERK_UI; // gibt es seit 0.8.6 nicht mehr (die 0.1 ist gelöscht)
  delete env.FORMWERK_PLUGINS; // eigener Plugin-Ordner nur, wenn ein Test ihn vorgibt (opts.env)
  delete env.FORMWERK_ERSTWAHL; // die Erstwahl nur, wenn ein Test sie verlangt (opts.env)
  delete env.FORMWERK_WILLKOMMEN; // der Willkommensschritt nur, wenn ein Test ihn verlangt (opts.env)
  Object.assign(env, opts.env);
  const app = await electron.launch({ args, cwd: new URL("..", import.meta.url).pathname, env });
  const seite = await app.firstWindow();
  await seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  return {
    app,
    seite,
    async beenden() {
      await app.close();
      if (!opts.ordner) rmSync(ordner, { recursive: true, force: true });
    },
  };
}

// Kurzschreibweise für Aufrufe der Test-Schnittstelle aus dem Test heraus
export const fw = <T>(seite: Page, f: (fw: TestSchnittstelle) => T | Promise<T>) =>
  seite.evaluate(`(${f.toString()})(window.__fw)`) as Promise<T>;

// Lagebericht für Fehlermeldungen (CI): Auswahl, Befehl, Modus, Hover, Kamera, Fenster, Fokus – als eine Zeile JSON.
// Gedacht für `expect(…, await lagebericht(seite))`, damit ein roter Lauf ohne Trace sagt, woran es lag.
export async function lagebericht(seite: Page, punkte: Record<string, [number, number, number]> = {}): Promise<string> {
  const r = await seite.evaluate((punkte) => {
    const f = window.__fw!;
    const z = f.szene() as unknown as Record<string, unknown> & { objekte: { id: string; art: string; sichtbar?: boolean }[] };
    const c = document.querySelector(".ansicht2-canvas")?.getBoundingClientRect();
    const a = document.activeElement;
    return {
      auswahl: z.auswahl, befehl: z.befehl, modus: z.modus, hinweis: z.hinweis, darstellung: z.darstellung, gizmo: z.gizmo, ansicht: z.ansicht,
      objekte: z.objekte.map((o) => `${o.id}:${o.art}${o.sichtbar === false ? ":aus" : ""}`),
      kamera: (f as unknown as { kamera?: () => unknown }).kamera?.() ?? null,
      bild: Object.fromEntries(Object.entries(punkte).map(([k, p]) => [k, f.welt2bild(p)])),
      canvas: c ? [c.x, c.y, c.width, c.height] : null,
      fenster: [innerWidth, innerHeight, devicePixelRatio],
      fokus: document.hasFocus(),
      aktiv: a ? (a.outerHTML.length > 220 ? a.outerHTML.slice(0, 220) + "…" : a.outerHTML) : null,
    };
  }, punkte);
  return JSON.stringify(r);
}

// Ältere Specs (vor 0.8.7) rechnen mit der Klassisch-Anordnung (Vorschlagsleiste, Seiten wie 0.8); seit 0.8.7 ist Werkstatt der Standard
export async function klassisch(seite: Page): Promise<void> {
  await seite.evaluate(() => window.__fw!.anordnungSetzen("klassisch"));
  await seite.locator(".app2[data-anordnung=\"klassisch\"]").waitFor();
}

// Vorschläge der Kontextleiste (Klassisch, ohne Befehl) in ihrer Reihenfolge, ohne „vorschlag-“. Seit 1.1 bleibt die
// Leiste eine Zeile: was nicht passt, steht hinter „+N ▾“ – die Liste wird dafür kurz geöffnet und mit Esc wieder
// geschlossen (Esc schließt zuerst sie, die Auswahl bleibt).
export async function vorschlaege(seite: Page): Promise<string[]> {
  const mehr = seite.getByTestId("vorschlaege-mehr");
  const ueberlauf = (await mehr.count()) > 0;
  const offen = ueberlauf && (await seite.getByTestId("vorschlaege-liste").count()) > 0;
  if (ueberlauf && !offen) {
    await mehr.click();
    await seite.getByTestId("vorschlaege-liste").waitFor();
  }
  const ids = await seite.locator('.befehlsleiste [data-testid^="vorschlag-"]').evaluateAll((l) => l.map((b) => b.getAttribute("data-testid")!.slice("vorschlag-".length)));
  if (ueberlauf && !offen) {
    await seite.keyboard.press("Escape");
    await seite.getByTestId("vorschlaege-liste").waitFor({ state: "detached" });
  }
  return ids;
}

// Hülle einer Skizze aus ihrem Modell in Welt – Linien exakt, Kreise und Bögen über ihre Punkte auf den
// Ebenenachsen (für die Prüfungen der Specs genügt das; exakt rechnet src/skizze/skizze.ts weltHuelle)
type V3e = [number, number, number];
export function skizzenHuelle(o: { ebene?: { ursprung: V3e; normale: V3e; xRichtung: V3e }; modell?: { punkte: { n: number; u: number; v: number }[]; elemente: { art: string; p: number[]; r?: number }[] } }): { min: V3e; max: V3e } {
  const e = o.ebene!, m = o.modell!;
  const n = e.normale, x = e.xRichtung;
  const y: V3e = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  const welt = (u: number, v: number): V3e => [0, 1, 2].map((i) => e.ursprung[i] + u * x[i] + v * y[i]) as V3e;
  const min: V3e = [Infinity, Infinity, Infinity], max: V3e = [-Infinity, -Infinity, -Infinity];
  const dazu = (p: V3e) => p.forEach((w, i) => ((min[i] = Math.min(min[i], w)), (max[i] = Math.max(max[i], w))));
  const lage = (k: number) => m.punkte.find((p) => p.n === k)!;
  for (const el of m.elemente) {
    if (el.art === "linie") for (const k of el.p) dazu(welt(lage(k).u, lage(k).v));
    else {
      const c = lage(el.p[0]);
      const r = el.r ?? Math.hypot(lage(el.p[1]).u - c.u, lage(el.p[1]).v - c.v);
      for (const [du, dv] of [[r, 0], [-r, 0], [0, r], [0, -r]]) dazu(welt(c.u + du, c.v + dv));
    }
  }
  return { min, max };
}
