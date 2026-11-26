// Die Zelle gegen das echte Electron (docs/plugins.md#abschottung): Plugins laufen in einem iframe mit
// sandbox="allow-scripts" auf app://zelle-<id>. Hier steht, was nur Chromium selbst beweist: die Seite lädt, sie hat
// weder Herkunft noch Preload noch Netz, sie kommt nicht aus ihrem Rahmen, und die App läuft mit den Wachen weiter.
// Die Entscheidungen der Wachen im Einzelnen prüft scripts/hauptprozess-test.mjs.
// Zweiter Teil: der Wirt (src/plugins/wirt.ts) mit einem Plugin in seiner Zelle – starten, planen, bauen mit dem
// echten Kern, Abbruch, Störung und Neustart. Vermittler, Leitung und Laufzeit im Einzelnen: scripts/zelle-test.ts.
import { expect, test, type Frame, type Page } from "@playwright/test";
import type { ZellenTest } from "../src/plugins/wirt.ts";
import { appStarten, type Sitzung } from "./app.ts";

let s: Sitzung;
type Navigation = { ziel: string; verhindert: boolean };
test.beforeAll(async () => {
  s = await appStarten();
  await s.app.evaluate(({ app, BrowserWindow }) => {
    const navigationen: Navigation[] = [];
    (app as unknown as { formwerkNavigationen: Navigation[] }).formwerkNavigationen = navigationen;
    BrowserWindow.getAllWindows()[0].webContents.on("will-frame-navigate", (e) => {
      navigationen.push({ ziel: e.url, verhindert: e.defaultPrevented });
    });
  });
  await s.seite.evaluate(() => {
    const verletzungen: string[] = [];
    (window as unknown as { __fwRahmenVerletzungen: string[] }).__fwRahmenVerletzungen = verletzungen;
    // Nur durchgesetzte Sperren der Rahmen-Richtlinie zählen (keine bloßen Berichte, keine andere Direktive)
    document.addEventListener("securitypolicyviolation", (e) => {
      if (e.effectiveDirective === "frame-src" && e.disposition === "enforce") verletzungen.push(e.blockedURI);
    });
  });
});

const navigationen = () => s.app.evaluate(({ app }) => (app as unknown as { formwerkNavigationen: Navigation[] }).formwerkNavigationen);
const verletzungen = () => s.seite.evaluate(() => (window as unknown as { __fwRahmenVerletzungen: string[] }).__fwRahmenVerletzungen);
async function navigationMerken() {
  return { navigation: (await navigationen()).length, verletzung: (await verletzungen()).length };
}
async function sperreAbwarten(ab: Awaited<ReturnType<typeof navigationMerken>>, ziel: string) {
  await expect.poll(async () => {
    const n = (await navigationen()).slice(ab.navigation);
    const v = (await verletzungen()).slice(ab.verletzung);
    return n.some((e) => e.ziel === ziel && e.verhindert) || v.some((url) => url === ziel || (ziel.startsWith("https:") && url === new URL(ziel).origin));
  }).toBe(true);
}
test.afterAll(async () => {
  await s?.beenden();
});

// Hängt einen Rahmen an die App-Seite; `sandbox: null` lässt das Attribut weg
async function rahmen(seite: Page, name: string, src: string, sandbox: string | null = "allow-scripts"): Promise<void> {
  await seite.evaluate(({ name, src, sandbox }) => {
    const f = document.createElement("iframe");
    f.name = name;
    if (sandbox !== null) f.setAttribute("sandbox", sandbox);
    f.style.display = "none";
    f.src = src;
    document.body.append(f);
  }, { name, src, sandbox });
}
async function zelle(seite: Page, id: string): Promise<Frame> {
  const url = `app://zelle-${id}/zelle.html`;
  await rahmen(seite, `zelle-${id}`, url);
  await expect.poll(() => seite.frames().some((f) => f.url() === url), { timeout: 15_000 }).toBe(true);
  const f = seite.frames().find((f) => f.url() === url)!;
  await f.waitForLoadState("load");
  return f;
}
// Promise → "ok" oder der Fehlername; nie ein Wurf (die Zelle soll scheitern dürfen, der Test nicht)
const versuch = (f: Frame | Page, code: string) => f.evaluate(`(async () => { try { await (${code}); return "ok"; } catch (e) { return "nein: " + (e && e.name); } })()`) as Promise<string>;

test("die App läuft mit den Wachen: Kern-Worker, WASM und Zwischenablage", async () => {
  // Der Kern hat geladen (Worker + WASM kommen über app://bundle, jetzt mit Einrahm-Verbot im Header) und rechnet
  await s.seite.waitForFunction(() => window.__fw?.kern !== undefined, null, { timeout: 60_000 });
  const volumen = await s.seite.evaluate(async () => {
    const k = window.__fw!.kern!;
    const h = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 20, 30] } })).koerper;
    return (await k.anfrage("info", { handle: h })).volumen;
  });
  expect(volumen).toBeCloseTo(6000, 3);
  // „Kollisionen kopieren“ braucht die Zwischenablage – das eine Recht, das der Hauptrahmen behält
  expect(await s.seite.evaluate(async () => (await navigator.permissions.query({ name: "clipboard-write" as PermissionName })).state)).toBe("granted");
  expect(await s.seite.evaluate(async () => (await navigator.permissions.query({ name: "geolocation" })).state)).not.toBe("granted");
});

test("die Zelle lädt als eigener, undurchsichtiger Rahmen – ohne Preload, ohne Netz", async () => {
  const f = await zelle(s.seite, "probe");
  expect(await f.evaluate(() => window.origin)).toBe("null");
  // kein Preload, kein Node, keine Brücke
  expect(await f.evaluate(() => [typeof (window as unknown as Record<string, unknown>).formwerk, typeof (window as unknown as Record<string, unknown>).formwerkTest, typeof (globalThis as Record<string, unknown>).require, typeof (globalThis as Record<string, unknown>).process])).toEqual(["undefined", "undefined", "undefined", "undefined"]);
  // kein Zugriff auf die App-Seite
  expect(await versuch(f, "Promise.resolve(parent.document.title)")).toMatch(/^nein: SecurityError/);
  expect(await versuch(f, "Promise.resolve(parent.__fw)")).toMatch(/^nein: SecurityError/);
  // kein Netz: weder nach draußen noch zum Bundle noch zur eigenen Zelle (connect-src 'none')
  for (const ziel of ["https://example.com/", "http://127.0.0.1:9/", "app://bundle/formwerk2.html", "app://zelle-probe/zelle.html", "file:///etc/passwd"]) {
    expect(await versuch(f, `fetch(${JSON.stringify(ziel)})`), ziel).toMatch(/^nein: /);
  }
  expect(await versuch(f, `new Promise((ja, nein) => { const w = new WebSocket("ws://127.0.0.1:9/"); w.onopen = ja; w.onerror = () => nein(new TypeError("zu")); })`)).toMatch(/^nein: /);
  // kein Speicher, keine Fenster, keine Unterrahmen
  expect(await versuch(f, "Promise.resolve(localStorage.length)")).toMatch(/^nein: SecurityError/);
  expect(await f.evaluate(() => window.open("https://example.com/") === null)).toBe(true);
  await f.evaluate(() => {
    const i = document.createElement("iframe");
    i.id = "unterrahmen-probe";
    document.addEventListener("securitypolicyviolation", (e) => { i.dataset.ergebnis = e.violatedDirective; }, { once: true });
    i.addEventListener("load", () => { i.dataset.ergebnis ??= "geladen"; }, { once: true });
    i.addEventListener("error", () => { i.dataset.ergebnis ??= "fehlgeschlagen"; }, { once: true });
    i.src = "app://zelle-probe/zelle.html";
    document.documentElement.append(i);
  });
  const ergebnis = () => f.evaluate(() => document.getElementById("unterrahmen-probe")?.dataset.ergebnis ?? "");
  await expect.poll(ergebnis, { timeout: 3000 }).not.toBe("");
  expect(await ergebnis()).toMatch(/^frame-src/);
  // keine Rechte
  expect(await versuch(f, `navigator.clipboard.writeText("x")`)).toMatch(/^nein: /);
});

test("eine Zelle kommt nicht aus ihrem Rahmen: kein Neuladen, kein Wechsel, kein Bundle", async () => {
  const f = await zelle(s.seite, "wandert");
  await f.evaluate(() => ((window as unknown as { marke: number }).marke = 7));
  // Sprünge innerhalb von app:// hält die Wache (will-frame-navigate) auf: das Dokument bleibt, wie es ist
  for (const sprung of ["location.reload()", `location.href = "app://zelle-anders/zelle.html"`, `location.href = "app://bundle/formwerk2.html"`, `top.location.href = "https://example.com/"`]) {
    const ab = await navigationMerken();
    const fehler = await f.evaluate(`try { ${sprung}; null } catch (e) { e.name }`) as string | null;
    if (fehler === null) {
      const ziel = sprung === "location.reload()" ? f.url() : sprung.includes("zelle-anders") ? "app://zelle-anders/zelle.html" : sprung.includes("bundle") ? "app://bundle/formwerk2.html" : "https://example.com/";
      await sperreAbwarten(ab, ziel);
    } else expect(fehler, sprung).toBe("SecurityError");
    const lebt = s.seite.frames().find((x) => x.name() === "zelle-wandert");
    expect(lebt?.url(), sprung).toBe("app://zelle-wandert/zelle.html");
    expect(await lebt!.evaluate(() => (window as unknown as { marke?: number }).marke), `${sprung}: dasselbe Dokument`).toBe(7);
  }
  // Sprünge nach draußen hält schon die CSP der App-Seite auf (frame-src app:): im Rahmen steht danach Chromiums
  // Fehlerseite; about:blank verlässt den Renderer gar nicht und hinterlässt ein leeres Dokument. In beiden Fällen
  // hat sich die Zelle selbst beendet – entkommen ist sie nicht, ihr Code läuft nicht mehr, und der Wirt ersetzt sie.
  const spruenge = [`location.href = "https://example.com/"`, `location.href = "data:text/html,<p>x"`, `location.href = URL.createObjectURL(new Blob(["<p>x"], { type: "text/html" }))`, `location.href = "about:blank"`];
  for (const [i, sprung] of spruenge.entries()) {
    const z = await zelle(s.seite, `tot-${i}`);
    const ab = await navigationMerken();
    await z.evaluate(`window.marke = 7; try { ${sprung} } catch {}`).catch(() => {});
    if (i === 3) await expect.poll(() => s.seite.frames().find((x) => x.name() === `zelle-tot-${i}`)?.url()).toBe("about:blank");
    // Den verhinderten Sprung meldet die Sicherheitsrichtlinie der Seite als durchgesetzte Sperre (frame-src; bei data:
    // und blob: ohne Adresse) – danach kann er nicht mehr ankommen
    else await expect.poll(async () => (await verletzungen()).length, { message: sprung }).toBeGreaterThan(ab.verletzung);
    const danach = s.seite.frames().find((x) => x.name() === `zelle-tot-${i}`);
    const url = danach?.url() ?? "";
    expect([`app://zelle-tot-${i}/zelle.html`, "chrome-error://chromewebdata/", "about:blank"], sprung).toContain(url);
    // Entweder dasselbe Dokument (der Sprung fand nicht statt) oder keines mehr vom Plugin
    const marke = await danach!.evaluate(() => (window as unknown as { marke?: number }).marke).catch(() => undefined);
    expect(marke === 7 ? url : "tot", sprung).toBe(marke === 7 ? `app://zelle-tot-${i}/zelle.html` : "tot");
  }
  expect(s.seite.url()).toBe("app://bundle/formwerk2.html");
  expect(await s.seite.evaluate(() => window.__fw !== undefined)).toBe(true);
});

test("Unterrahmen gibt es nur als Zelle: das Bundle und Fremdes lassen sich nicht einrahmen", async () => {
  const geladen = async (name: string) => {
    const f = s.seite.frames().find((x) => x.name() === name);
    // Ein verhinderter Rahmen bleibt leer (about:blank) oder zeigt Chromiums Fehlerseite – nie die App
    return f ? await f.evaluate(() => (window as unknown as { __fw?: unknown }).__fw !== undefined || document.querySelector(".app2") !== null).catch(() => false) : false;
  };
  let ab = await navigationMerken();
  await rahmen(s.seite, "bundle-drin", "app://bundle/formwerk2.html", null);
  await sperreAbwarten(ab, "app://bundle/formwerk2.html");
  expect(await geladen("bundle-drin")).toBe(false);
  ab = await navigationMerken();
  await rahmen(s.seite, "bundle-sandkasten", "app://bundle/formwerk2.html");
  await sperreAbwarten(ab, "app://bundle/formwerk2.html");
  expect(await geladen("bundle-sandkasten")).toBe(false);
  ab = await navigationMerken();
  await rahmen(s.seite, "fremd", "https://example.com/", null);
  await sperreAbwarten(ab, "https://example.com/");
  expect(s.seite.frames().find((x) => x.name() === "fremd")?.url() ?? "").not.toContain("example.com");
  // Eine Zellen-Datei, die nicht die Zellen-Seite ist, wird kein Rahmen
  ab = await navigationMerken();
  await rahmen(s.seite, "skript", "app://zelle-probe/zelle.js");
  await sperreAbwarten(ab, "app://zelle-probe/zelle.js");
  expect(s.seite.frames().find((x) => x.name() === "skript")?.url() ?? "").not.toContain("zelle.js");
});

// ── Der Wirt: ein Plugin in seiner Zelle ──

const PLUGIN = `
export default function (fw) {
  const versuch = async (f) => { try { await f(); return "ok"; } catch { return "nein"; } };
  fw.erzeuger({
    art: "klotz", version: 1, name: "Klotz",
    parameter: { breite: fw.mm(20, { min: 1 }) },
    plan(p) {
      if (p.breite < 1) throw fw.fehler("Zu schmal", "breite");
      return { plan: { b: p.breite } };
    },
    async bauen(plan, kern, o) {
      if (plan.wie === "haengt") for (;;) {}
      if (plan.wie === "schleife") for (;;) await kern.quader({ ecke: [0, 0, 0], groesse: [1, 1, 1] });
      o.fortschritt(0.5, "Quader");
      const q = await kern.quader({ ecke: [0, 0, 0], groesse: [plan.b, plan.b, 10] });
      if (plan.wie === "netz") {
        const netz = [
          await versuch(() => fetch("https://example.com/")),
          await versuch(() => fetch("app://bundle/formwerk2.html")),
          await versuch(() => import("https://example.com/x.js")),
          await versuch(() => new Promise((ja, nein) => { const w = new WebSocket("ws://127.0.0.1:9/"); w.onopen = ja; w.onerror = () => nein(new Error("zu")); })),
        ];
        const umgebung = [typeof window, typeof document, typeof require, typeof process, self.origin];
        return { teile: [{ rolle: "klotz", name: "Klotz", handle: q }], info: [{ name: "Netz", wert: netz.join() }, { name: "Umgebung", wert: umgebung.join() }] };
      }
      const z = await kern.zylinder({ basis: [plan.b / 2, plan.b / 2, 0], achse: [0, 0, 1], radius: 2, hoehe: 10 });
      return { teile: [{ rolle: "klotz", name: "Klotz", handle: await kern.abziehen(q, z) }], hinweise: ["Stufe " + o.stufe] };
    },
  });
}`;

interface Antwort<T> {
  wert?: T;
  fehler?: string;
  code?: string;
  feld?: string;
}
interface Bau {
  bau: { teile: { rolle: string; name: string; handle: number }[]; info: { name?: string; wert: string }[]; hinweise: string[] };
  fortschritt: number;
}
// Ruf an die Test-Schnittstelle des Wirts. Fehler kommen als Daten zurück – über evaluate ginge ihr Code verloren.
async function wirt<T = unknown>(m: keyof ZellenTest, ...a: unknown[]): Promise<Antwort<T>> {
  await s.seite.waitForFunction(() => window.__fw?.kern !== undefined && window.__fwZelle !== undefined, null, { timeout: 60_000 });
  return (await s.seite.evaluate(async ({ m, a }) => {
    try {
      const f = window.__fwZelle![m] as (...x: unknown[]) => unknown;
      return { wert: await f(...a) };
    } catch (e) {
      const f = e as { message?: string; code?: string; feld?: string } | null;
      return { fehler: String(f?.message ?? e), code: f?.code, feld: f?.feld };
    }
  }, { m, a })) as Antwort<T>;
}
const starte = (id: string, o: object = {}, code = PLUGIN) => wirt<{ art: string; version: number; name: string; parameter: unknown }[]>("starten", { id, name: "Probe", code }, o);
const zustand = async (id: string) => (await wirt<{ verbunden: boolean; rahmen: number; starts: number; beendet: boolean } | null>("zustand", id)).wert;
const handles = () => s.seite.evaluate(async () => (await window.__fw!.kern!.anfrage("status", {})).handles);
const freigeben = (h: number) => s.seite.evaluate(async (h) => void (await window.__fw!.kern!.anfrage("freigeben", { handles: [h] })), h);
const rahmenZahl = (id: string) => s.seite.evaluate((name) => document.querySelectorAll(`iframe[name="${name}"]`).length, `zelle-${id}`);

test("der Wirt startet ein Plugin in seiner Zelle: anmelden, planen, bauen mit dem echten Kern", async () => {
  const b = await starte("wirt");
  expect(b.fehler).toBeUndefined();
  expect(b.wert!.map((d) => [d.art, d.version, d.name])).toEqual([["klotz", 1, "Klotz"]]);
  expect(b.wert![0].parameter).toEqual({ breite: { typ: "mm", start: 20, min: 1 } });
  // Die Zelle ist ein unsichtbarer Rahmen der App-Seite, ohne Herkunft
  expect(s.seite.frames().find((x) => x.name() === "zelle-wirt")?.url()).toBe("app://zelle-wirt/zelle.html");
  expect(await s.seite.evaluate(() => {
    const r = document.querySelector<HTMLIFrameElement>('iframe[name="zelle-wirt"]')!;
    return [r.getAttribute("sandbox"), r.hidden, getComputedStyle(r).display];
  })).toEqual(["allow-scripts", true, "none"]);
  expect(await zustand("wirt")).toEqual({ verbunden: true, rahmen: 1, starts: 1, beendet: false });

  expect(await wirt("plan", "wirt", "klotz", { breite: 30 })).toEqual({ wert: { plan: { b: 30 }, info: [], hinweise: [], vorschau: "voll" } });
  expect(await wirt("plan", "wirt", "klotz", { breite: 0 })).toMatchObject({ fehler: "Zu schmal", feld: "breite" });

  const vorher = await handles();
  const r = await wirt<Bau>("bauen", "wirt", "klotz", { b: 30 });
  expect(r.fehler).toBeUndefined();
  const { bau, fortschritt } = r.wert!;
  expect(bau.teile.map((t) => [t.rolle, t.name])).toEqual([["klotz", "Klotz"]]);
  expect(bau.hinweise).toEqual(["Stufe voll"]);
  expect(fortschritt).toBe(1);
  // Der Körper gehört jetzt dem Kern: Quader 30×30×10 minus Bohrung r = 2. Quader und Zylinder sind wieder frei.
  const volumen = await s.seite.evaluate(async (h) => (await window.__fw!.kern!.anfrage("info", { handle: h })).volumen, bau.teile[0].handle);
  expect(volumen).toBeCloseTo(9000 - Math.PI * 4 * 10, 1);
  expect(await handles()).toBe(vorher + 1);
  await freigeben(bau.teile[0].handle);
  expect(await handles()).toBe(vorher);

  // Eine zweite Zelle mit derselben Kennung ersetzt die erste; beenden räumt den Rahmen weg
  expect((await starte("wirt")).fehler).toBeUndefined();
  expect(await rahmenZahl("wirt")).toBe(1);
  await wirt("beenden", "wirt");
  expect(await rahmenZahl("wirt")).toBe(0);
  expect(await zustand("wirt")).toBeNull();
  expect(await wirt("plan", "wirt", "klotz", { breite: 30 })).toMatchObject({ fehler: "Zelle „wirt“ läuft nicht" });
});

test("das Plugin im Worker hat weder Netz noch Fenster noch Node", async () => {
  expect((await starte("wirt-netz")).fehler).toBeUndefined();
  const r = await wirt<Bau>("bauen", "wirt-netz", "klotz", { b: 10, wie: "netz" });
  expect(r.fehler).toBeUndefined();
  expect(r.wert!.bau.info).toEqual([
    { name: "Netz", wert: "nein,nein,nein,nein" },
    { name: "Umgebung", wert: "undefined,undefined,undefined,undefined,null" },
  ]);
  await freigeben(r.wert!.bau.teile[0].handle);
  await wirt("beenden", "wirt-netz");
});

test("ein Abbruch kommt im Plugin an: der Bau endet, seine Körper gehen zurück, die Zelle bleibt", async () => {
  expect((await starte("wirt-abbruch")).fehler).toBeUndefined();
  const vorher = await handles();
  expect(await wirt("bauen", "wirt-abbruch", "klotz", { b: 10, wie: "schleife" }, { abbrechenNach: 150 })).toMatchObject({ fehler: "abgebrochen", code: "abgebrochen" });
  await expect.poll(handles, { timeout: 10_000 }).toBe(vorher);
  expect(await wirt("plan", "wirt-abbruch", "klotz", { breite: 5 })).toEqual({ wert: { plan: { b: 5 }, info: [], hinweise: [], vorschau: "voll" } });
  expect(await zustand("wirt-abbruch")).toEqual({ verbunden: true, rahmen: 1, starts: 1, beendet: false });
  await wirt("beenden", "wirt-abbruch");
});

test("ein hängendes Plugin wird beendet und beim nächsten Ruf neu gestartet; eine tote Zelle bekommt einen frischen Rahmen", async () => {
  const id = "wirt-stoerung";
  expect((await starte(id, { fristen: { plan: 1500, bauen: 1500, abbruch: 500 }, start: { ping: 500 } })).fehler).toBeUndefined();
  const vorher = await handles();
  // Endlosschleife im Worker: nur die Frist des Wirts holt den Ruf zurück
  expect(await wirt("bauen", id, "klotz", { b: 10, wie: "haengt" })).toMatchObject({ fehler: "Das Plugin antwortet nicht.", code: "gestoert" });
  expect(await zustand(id)).toEqual({ verbunden: false, rahmen: 1, starts: 1, beendet: false });
  expect(await handles()).toBe(vorher);
  expect(await wirt("plan", id, "klotz", { breite: 5 })).toEqual({ wert: { plan: { b: 5 }, info: [], hinweise: [], vorschau: "voll" } });
  expect(await zustand(id)).toEqual({ verbunden: true, rahmen: 1, starts: 2, beendet: false });

  // Die Seite der Zelle verschwindet (about:blank lässt sich nicht aufhalten): der Ruf dorthin läuft in die Frist,
  // der nächste findet die Seite nicht mehr und bekommt einen frischen Rahmen
  await s.seite.frames().find((x) => x.name() === `zelle-${id}`)!.evaluate(`location.href = "about:blank"`).catch(() => {});
  await expect.poll(() => s.seite.frames().some((x) => x.name() === `zelle-${id}` && x.url() === "about:blank")).toBe(true);
  expect(await wirt("plan", id, "klotz", { breite: 5 })).toMatchObject({ code: "gestoert" });
  expect(await wirt("plan", id, "klotz", { breite: 6 })).toEqual({ wert: { plan: { b: 6 }, info: [], hinweise: [], vorschau: "voll" } });
  expect(await zustand(id)).toEqual({ verbunden: true, rahmen: 2, starts: 3, beendet: false });
  expect(await rahmenZahl(id)).toBe(1);
  const r = await wirt<Bau>("bauen", id, "klotz", { b: 10 });
  expect(r.fehler).toBeUndefined();
  await freigeben(r.wert!.bau.teile[0].handle);
  await wirt("beenden", id);
});

test("was kein Plugin ist, startet nicht – und hinterlässt keine Zelle", async () => {
  for (const [code, text] of [
    ["export default function (fw) { das ist kein JavaScript", /startet nicht/],
    ["export const x = 1;", /startet nicht/],
    ["export default function () { throw new Error('mag nicht'); }", /mag nicht/],
  ] as const) {
    const r = await starte("wirt-kaputt", {}, code);
    expect(r.wert, code).toBeUndefined();
    expect(r.fehler, code).toMatch(text);
    expect(await rahmenZahl("wirt-kaputt"), code).toBe(0);
    expect(await zustand("wirt-kaputt"), code).toBeNull();
  }
  // Ein Plugin, das nichts anmeldet, ist erlaubt – künftig kann es andere Beiträge als Erzeuger geben
  expect(await starte("wirt-leer", {}, "export default function () {}")).toEqual({ wert: [] });
  await wirt("beenden", "wirt-leer");
  expect(await rahmenZahl("wirt-leer")).toBe(0);
  expect(await starte("Wirt Kaputt")).toMatchObject({ fehler: "Die Kennung eines Plugins besteht aus Kleinbuchstaben, Ziffern und Bindestrichen." });
  // Die App hat von alledem nichts gemerkt
  expect(s.seite.url()).toBe("app://bundle/formwerk2.html");
  expect(await handles()).toBeGreaterThanOrEqual(0);
});
