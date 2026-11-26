// Ausfälle von Kern und Oberfläche gegen das echte Electron: kein Ausfall führt in eine Sackgasse.
//   Nativer Kern stirbt dreimal in Folge  → Startgrenze (kernprozess.cjs), das Band über der Ansicht sagt „ausgefallen“
//                                          und bietet Auswege an; „Neu starten“ gibt dem Kern-Host einen neuen Anlauf,
//                                          danach rechnet er wieder.
//   … und „Mit eingebautem Rechner …“     → der Hauptprozess beendet den Host für diese Sitzung und lädt die Oberfläche
//                                          neu (?rechner=eingebaut); sie rechnet dann mit dem WASM-Kern.
//   Oberfläche abgestürzt                 → webContents.forcefullyCrashRenderer(): main.cjs lädt sie neu, sie sagt warum,
//                                          und der Autosave von vorher wird zum Wiederherstellen angeboten.
//   Rückgängig nach einem Absturz         → ein kleiner Verlauf (Quader, Quader, abziehen, runden), der Kern stirbt wirklich
//                                          (nativ: SIGKILL auf den Host; eingebaut: der Worker wird beendet und PortKern
//                                          bekommt sein Ende gemeldet); danach führen Strg+Z, Strg+Z, Strg+Y durch dieselben
//                                          Stände (Volumen jedes Körpers) wie davor.
//   Hängende schnelle Berechnung          → eine festgefahrene Anfrage (Test-Anfrage des Kerns, 120 s): das Band sagt
//                                          „läuft seit …“, „Neu starten“ holt den Kern zurück, die Teile sind da.
// Nach einem Absturz des Renderers ist die Playwright-Seite dahin („Page crashed“, auch wenn Electron dasselbe Fenster
// neu lädt) – geprüft wird dann über den Hauptprozess (webContents.executeJavaScript, Nutzerordner, Protokoll).
// Bausteine einzeln: scripts/kernband-ui-test.tsx (Band, Auswege, Fehlergrenze), scripts/renderer-absturz-test.mjs
// (Neuladen, Drossel, Fehlerseite, kern-eingebaut), scripts/hauptprozess-test.mjs (Startgrenze).
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appStarten, fw, type Sitzung } from "./app.ts";

// Ohne nativen Kern (CI: FORMWERK_OHNE_NATIV=1) entfallen die Tests des Kern-Hosts – der Absturz der Oberfläche läuft immer
const OHNE_NATIV = process.env.FORMWERK_OHNE_NATIV === "1";
const GRUND = "nativer Kern nicht gebaut (FORMWERK_OHNE_NATIV=1)";

const ordner: string[] = [];
const neuerOrdner = () => (ordner.push(mkdtempSync(join(tmpdir(), "formwerk-e2e-ausfall-"))), ordner.at(-1)!);
const offen = new Set<Sitzung>();
test.afterEach(async () => {
  for (const s of offen) await s.beenden().catch(() => {});
  offen.clear();
});
test.afterAll(() => {
  for (const o of ordner) rmSync(o, { recursive: true, force: true });
});

async function starten(o?: string, env?: Record<string, string>): Promise<Sitzung> {
  const s = await appStarten({ ...(o ? { ordner: o } : {}), ...(env ? { env } : {}) });
  offen.add(s);
  await s.seite.waitForFunction(() => !!window.__fw?.kern, null, { timeout: 30_000 });
  await expect(s.seite.getByTestId("kern-status")).toContainText("Kern bereit", { timeout: 30_000 });
  await fw(s.seite, (f) => f.untaetig());
  return s;
}

// Bis f() einen Wert liefert, der ok ist – gibt ihn zurück (expect.poll gibt keinen Wert). Ein einzelner Aufruf, der
// scheitert oder gar nicht antwortet (JavaScript in einer Seite, deren Prozess gerade tot ist oder lädt: executeJavaScript
// wird dann nie erfüllt), zählt als „noch nicht“ und hält das Warten nicht an – es endet nach `ms` mit einer Fehlermeldung
// statt erst mit dem Zeitlimit des ganzen Tests.
async function bis<T>(f: () => Promise<T>, ok: (x: T) => boolean, was: string, ms = 30_000): Promise<T> {
  const ende = Date.now() + ms;
  let zuletzt: unknown = "kein Wert";
  for (;;) {
    let timer: NodeJS.Timeout | undefined;
    try {
      const x = await Promise.race([f(), new Promise<never>((_, nein) => (timer = setTimeout(() => nein(new Error("keine Antwort binnen 10 s")), 10_000)))]);
      zuletzt = x;
      if (ok(x)) return x;
    } catch (fehler) {
      zuletzt = `Fehler: ${(fehler as Error).message}`;
    } finally {
      clearTimeout(timer);
    }
    if (Date.now() > ende) throw new Error(`${was}: nach ${ms / 1000} s nicht eingetreten (zuletzt ${JSON.stringify(zuletzt)})`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

type KernHost = { pid: number | null; zustand: string; fehlstarts: number; generation: number; eingebaut: boolean };
const kernHost = (app: ElectronApplication) =>
  app.evaluate(({ app }) => {
    const k = (app as unknown as { formwerkKern: { pid?: number; zustand: string; fehlstarts: number; generation: number; eingebaut?: boolean } }).formwerkKern;
    return { pid: k.pid ?? null, zustand: k.zustand, fehlstarts: k.fehlstarts, generation: k.generation, eingebaut: !!k.eingebaut };
  }) as Promise<KernHost>;
const hostToeten = (app: ElectronApplication, pid: number) => app.evaluate((_e, pid) => process.kill(pid, "SIGKILL"), pid);

// Drei Fehlstarts in Folge: jeden neuen Host sofort wieder beenden (vor „bereit“ bzw. in seinen ersten 10 s)
async function dreimalToeten(app: ElectronApplication) {
  let vorher: number | null = null;
  for (let i = 1; i <= 3; i++) {
    const h = await bis(() => kernHost(app), (k) => k.pid !== null && k.pid !== vorher, `Kern-Host Nr. ${i}`);
    await hostToeten(app, h.pid!);
    vorher = h.pid;
  }
  return bis(() => kernHost(app), (k) => k.zustand === "ausgefallen", "Startgrenze");
}

const quaderVolumen = (seite: Page) =>
  fw(seite, async (f) => {
    const q = (await f.kern!.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 20, 30] } })).koerper;
    return (await f.kern!.anfrage("info", { handle: q })).volumen;
  });

test("nativer Kern stirbt dreimal in Folge: das Band sagt „ausgefallen“ mit Auswegen, „Neu starten“ – danach rechnet er wieder", async () => {
  test.skip(OHNE_NATIV, GRUND);
  test.setTimeout(180_000);
  const s = await starten();
  // Vorher ein Körper in der Szene: ein Ausfall des Kerns darf ihn nicht kosten
  await quader(s.seite, 20, 20, 10);
  const teile = await koerperIds(s.seite);
  expect(teile).toHaveLength(1);
  const vorher = await kernHost(s.app);
  expect(vorher.zustand).toBe("bereit");

  const aus = await dreimalToeten(s.app);
  expect(aus.pid, "kein Host läuft mehr").toBeNull();
  // Das Beobachtungsfenster erfasst unerwünschte automatische Neustarts nach dem Ausfall.
  await new Promise((r) => setTimeout(r, 1500));
  expect((await kernHost(s.app)).pid).toBeNull();

  const band = s.seite.getByTestId("berechnung-band");
  await expect(band).toHaveAttribute("data-lage", "ausgefallen", { timeout: 15_000 });
  await expect(s.seite.getByTestId("berechnung-lage")).toContainText("Die Berechnung ist ausgefallen und startet nicht mehr von selbst.");
  await expect(s.seite.getByTestId("berechnung-neustart")).toBeVisible();
  await expect(s.seite.getByTestId("berechnung-eingebaut")).toBeVisible();
  await expect(s.seite.getByTestId("kern-status")).toHaveAttribute("data-lage", "ausgefallen");

  await s.seite.getByTestId("berechnung-neustart").click();
  // von Hand neu gestartet: kein „abgestürzt“, sondern „wurde neu gestartet“ (eine Info steht 4 s – gleich prüfen)
  await expect(s.seite.locator(".meldung2")).toContainText("Die Berechnung wurde neu gestartet – alle Teile sind zurück.", { timeout: 30_000 });
  await expect(band).toHaveCount(0, { timeout: 30_000 }); // bereit: kein Band
  const nachher = await bis(() => kernHost(s.app), (k) => k.zustand === "bereit", "Kern bereit");
  expect(nachher.fehlstarts).toBe(0);
  expect(nachher.generation).toBeGreaterThan(vorher.generation);
  expect(await quaderVolumen(s.seite)).toBeCloseTo(10 * 20 * 30, 6);
  // „alle Teile sind zurück“: derselbe Körper, und der neue Kern rechnet mit ihm
  expect(await koerperIds(s.seite)).toEqual(teile);
  expect(await koerperVolumen(s.seite, teile[0])).toBeCloseTo(20 * 20 * 10, 6);
});

test("nativer Kern ausgefallen, „Mit eingebautem Rechner weiterarbeiten“: der Host kommt nicht wieder, die Oberfläche lädt neu und rechnet mit dem eingebauten Rechner", async () => {
  test.skip(OHNE_NATIV, GRUND);
  test.setTimeout(300_000);
  const o = neuerOrdner();
  const s = await starten(o);
  // Vorher ein gesicherter Körper: das Neuladen holt die Szene nicht aus dem Speicher, sondern bietet die Sicherung an
  const sicherung = await quaderMitAutosave(s.seite, o);
  await dreimalToeten(s.app);
  await expect(s.seite.getByTestId("berechnung-band")).toHaveAttribute("data-lage", "ausgefallen", { timeout: 15_000 });
  // Neuladen ist eine Navigation, kein Absturz: die Playwright-Seite bleibt
  const geladen = s.seite.waitForEvent("load", { timeout: 30_000 });
  await s.seite.getByTestId("berechnung-eingebaut").click();
  await geladen;
  expect(s.seite.url()).toMatch(/formwerk2\.html\?rechner=eingebaut$/);
  await s.seite.waitForFunction(() => !!window.__fw?.kern, null, { timeout: 60_000 });
  expect(await s.seite.evaluate(() => window.formwerkOhneNativ === true)).toBe(true);
  await expect(s.seite.getByTestId("kern-status")).toContainText("Kern bereit", { timeout: 60_000 });
  await expect(s.seite.locator(".meldung2")).toContainText("Formwerk rechnet jetzt mit dem eingebauten Rechner");
  expect(await quaderVolumen(s.seite)).toBeCloseTo(10 * 20 * 30, 6);
  expect(await fw(s.seite, async (f) => (await f.kern!.anfrage("status", {})).kern)).toBe("wasm");
  const k = await kernHost(s.app);
  expect([k.eingebaut, k.zustand, k.pid]).toEqual([true, "aus", null]);
  // kein Band: der eingebaute Rechner läuft
  await expect(s.seite.getByTestId("berechnung-band")).toHaveCount(0);
  // Der Körper von vorher ist nicht verloren: seine Sicherung liegt beiseite, das Startfenster bietet sie an, und mit dem
  // eingebauten Rechner kommt derselbe Quader zurück
  await angebotWiederherstellen(s.app, o, sicherung, 20 * 20 * 10);
});

// ── Rückgängig nach einem echten Absturz des Kerns ────────────────────────────────────────────────────────────────
// Die Stände im Verlauf sind Handles im Kern; stirbt er, kommen sie aus dem Journal (nativ) bzw. dem Vorrat (eingebaut)
// zurück. Prüfstein: nach dem Absturz führt Strg+Z zweimal und Strg+Y einmal durch genau die Stände von vorher.
async function rueckgaengigNachAusfall(s: Sitzung, ausfallen: () => Promise<void>, wiederda: () => Promise<void>) {
  const staende = await verlaufBauen(s.seite);
  // die Schritte unterscheiden sich wirklich (sonst bewiese der Vergleich nichts)
  expect(new Set(staende.map((x) => JSON.stringify(x))).size).toBe(staende.length);
  const [, , zwei, abgezogen, gerundet] = staende;
  expect(gerundet[0]).toBeCloseTo(abgezogen[0] - (16 - 4 * Math.PI) * 40, 6); // Rundung r 4 an einer Kante der Länge 40
  expect(abgezogen).toEqual([24000]); // 40 × 40 × 20 − 20 × 20 × 20 (B ragt über A hinaus, der Rest fällt weg)

  // Auch eine Auswahl ist ein Eintrag im Rückgängig-Verlauf (Kante anklicken, Körper wählen): ein Schritt „zurück“ ist darum
  // ein Strg+Z bis sich die Körper ändern. Wie viele Tastendrücke das je Schritt sind, misst der Lauf vor dem Absturz; danach
  // gelten genau dieselben Drücke und müssen zu denselben Ständen führen.
  const schritt = async (taste: "Control+z" | "Control+y", erwartet: number[]) => {
    for (let n = 1; n <= 6; n++) {
      await zurueck(s.seite, taste);
      if (JSON.stringify(await stand(s.seite)) === JSON.stringify(erwartet)) return n;
    }
    throw new Error(`${taste}: der Stand ${JSON.stringify(erwartet)} kam auch nach 6 Tastendrücken nicht`);
  };
  const vorher = [await schritt("Control+z", abgezogen), await schritt("Control+z", zwei), await schritt("Control+y", abgezogen)];
  // zurück an die Spitze des Verlaufs
  for (let i = 0; i < vorher[0] + vorher[1] - vorher[2]; i++) await zurueck(s.seite, "Control+y");
  expect(await stand(s.seite)).toEqual(gerundet);

  await ausfallen();
  await wiederda();
  // nach der Wiederherstellung steht die Szene wie vorher
  expect(await stand(s.seite)).toEqual(gerundet);

  // Strg+Z zweimal, Strg+Y einmal (je Schritt so viele Drücke wie vorher): danach derselbe Stand wie vorher
  const nach = async (taste: "Control+z" | "Control+y", druecke: number, erwartet: number[], was: string) => {
    for (let i = 0; i < druecke; i++) await zurueck(s.seite, taste);
    expect(await stand(s.seite), was).toEqual(erwartet);
  };
  await nach("Control+z", vorher[0], abgezogen, "Strg+Z, 1. Schritt: vor der Rundung");
  await nach("Control+z", vorher[1], zwei, "Strg+Z, 2. Schritt: vor dem Abziehen");
  await nach("Control+y", vorher[2], abgezogen, "Strg+Y: wieder abgezogen");
  // und der Kern rechnet weiter: ein neuer Quader entsteht
  await quader(s.seite, 10, 10, 10, 100, 100);
  expect((await stand(s.seite)).includes(1000)).toBe(true);
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
}

test("Rückgängig nach einem echten Absturz des nativen Kerns: Strg+Z zweimal und Strg+Y einmal führen durch die Stände von vorher", async () => {
  test.skip(OHNE_NATIV, GRUND);
  test.setTimeout(180_000);
  const s = await starten();
  const vor = await kernHost(s.app);
  await rueckgaengigNachAusfall(
    s,
    async () => void (await hostToeten(s.app, (await kernHost(s.app)).pid!)),
    async () => {
      const k = await bis(() => kernHost(s.app), (h) => h.pid !== null && h.pid !== vor.pid && h.zustand === "bereit" && h.generation > vor.generation, "neuer Kern-Host bereit");
      expect(k.zustand).toBe("bereit");
      await expect(s.seite.getByTestId("kern-status")).toContainText("Kern bereit", { timeout: 30_000 });
    },
  );
});

// Der eingebaute Rechner (WASM-Worker im Renderer) hat keinen Hauptprozess, der ihn beenden lässt: der Test beendet den
// echten Worker aus der Seite (terminate) und meldet PortKern das Ende wie der Browser einen Absturz (error-Ereignis am Worker) –
// ohne die Meldung bliebe ein still beendeter Worker „bereit“ (kern2/client.ts, „Grenze“).
test("Rückgängig nach einem Absturz des eingebauten Rechners (Worker beendet): Strg+Z zweimal und Strg+Y einmal führen durch die Stände von vorher", async () => {
  test.setTimeout(180_000);
  const s = await starten(undefined, { FORMWERK_OHNE_NATIV: "1" });
  expect(await fw(s.seite, async (f) => (await f.kern!.anfrage("status", {})).kern)).toBe("wasm");
  await rueckgaengigNachAusfall(
    s,
    async () => {
      await s.seite.evaluate(() => {
        const k = window.__fw!.kern as unknown as { endpunkt: Worker };
        (window as unknown as { __alterWorker: Worker }).__alterWorker = k.endpunkt;
        k.endpunkt.terminate();
        k.endpunkt.dispatchEvent(new ErrorEvent("error", { message: "Worker beendet (Test)" }));
      });
    },
    async () => {
      await bis(
        () => s.seite.evaluate(() => {
          const k = window.__fw!.kern as unknown as { endpunkt: Worker | null; zustand: string };
          return k.zustand === "bereit" && k.endpunkt !== null && k.endpunkt !== (window as unknown as { __alterWorker: Worker }).__alterWorker;
        }),
        (x) => x,
        "neuer Worker bereit",
        60_000,
      );
      await fw(s.seite, (f) => f.untaetig());
    },
  );
});

// ── Hängende schnelle Berechnung ─────────────────────────────────────────────────────────────────────────────────
// Der native Kern hat eine Test-Anfrage „test_haengen“: sie hängt die angegebenen Sekunden, rechnet nichts, antwortet nicht
// und lässt sich nicht abbrechen – wie eine festgefahrene Rechnung, aber unabhängig vom Tempo des Rechners. Sie geht nur,
// wenn im Prozess des Kerns FORMWERK_KERN_TESTHAKEN=1 gesetzt ist (der Kern-Host erbt die Umgebung der App); sonst
// antwortet der Kern mit „nicht_unterstuetzt“.
const HAENGEN_SEKUNDEN = 120;
const haengenStarten = (seite: Page, sekunden: number) =>
  seite.evaluate((sekunden) => {
    const k = window.__fw!.kern!;
    const w = window as unknown as { __haengen?: string };
    w.__haengen = "läuft";
    // „test_haengen“ steht nicht im Anfragetyp der Oberfläche – es ist eine reine Testanfrage des Kerns
    void (k.anfrage as unknown as (art: string, daten: object) => Promise<unknown>)("test_haengen", { sekunden }).then(
      () => (w.__haengen = "fertig"),
      (e) => (w.__haengen = `abgebrochen: ${(e as { code?: string }).code ?? String(e)}`),
    );
  }, sekunden);
const haengenStand = (seite: Page) => seite.evaluate(() => (window as unknown as { __haengen?: string }).__haengen ?? "");

test("Hängende schnelle Berechnung im nativen Kern: das Band sagt „läuft seit …“ und bietet „Neu starten“, danach läuft der Kern wieder, die Teile sind da und ein neuer Befehl rechnet", async () => {
  test.skip(OHNE_NATIV, GRUND);
  test.setTimeout(180_000);
  const s = await starten(undefined, { FORMWERK_KERN_TESTHAKEN: "1" });
  // Zwei Teile in der Szene (Körper mit Handles im Kern): sie müssen den Neustart überstehen
  await quader(s.seite, 20, 20, 10);
  await quader(s.seite, 10, 10, 10, 50, 0);
  const teile = await koerperIds(s.seite);
  expect(teile).toHaveLength(2);
  const vorher = await stand(s.seite);
  expect(vorher).toEqual([1000, 4000]);
  const host = await kernHost(s.app);

  await haengenStarten(s.seite, HAENGEN_SEKUNDEN);
  // Der Host rechnet wirklich: eine zweite Anfrage bekommt in dieser Zeit keine Antwort
  const antwort = await s.seite.evaluate(() => Promise.race([window.__fw!.kern!.anfrage("status", {}).then(() => "antwort", () => "fehler"), new Promise((r) => setTimeout(() => r("keine Antwort"), 2000))]));
  expect(antwort).toBe("keine Antwort");
  expect(await haengenStand(s.seite), "die hängende Anfrage läuft (der Kern hat sie nicht abgelehnt)").toBe("läuft");

  // Nach 10 s Rechnen zeigt das Band die Lage und genau einen Ausweg: „Neu starten“ (nichts abgebrochen, nichts von selbst)
  const band = s.seite.getByTestId("berechnung-band");
  await expect(band).toHaveAttribute("data-lage", "rechnet", { timeout: 40_000 });
  expect(await haengenStand(s.seite)).toBe("läuft"); // sie hängt noch: das Band kam nicht, weil sie fertig war
  await expect(s.seite.getByTestId("berechnung-lage")).toContainText(/Die Berechnung läuft seit \d+ s\./);
  await expect(s.seite.getByTestId("kern-status")).toContainText(/Kern rechnet seit \d+ s/);
  await expect(s.seite.getByTestId("berechnung-neustart")).toBeVisible();
  await expect(s.seite.getByTestId("berechnung-eingebaut")).toHaveCount(0);
  expect((await kernHost(s.app)).pid, "Formwerk beendet den Host nicht von selbst").toBe(host.pid);

  await s.seite.getByTestId("berechnung-neustart").click();
  await expect(s.seite.locator(".meldung2")).toContainText("Die Berechnung wurde neu gestartet – alle Teile sind zurück.", { timeout: 60_000 });
  await expect(band).toHaveCount(0, { timeout: 30_000 });
  const nachher = await bis(() => kernHost(s.app), (k) => k.zustand === "bereit" && k.pid !== null && k.pid !== host.pid && k.generation > host.generation, "neuer Kern-Host bereit");
  expect(nachher.fehlstarts).toBe(0);
  // die hängende Anfrage endete mit einem Fehler, nicht mit einem Ergebnis
  expect(await bis(() => haengenStand(s.seite), (x) => x.startsWith("abgebrochen"), "Anfrage abgebrochen", 10_000)).toBe("abgebrochen: kern_abgestuerzt");
  // die Teile sind da: dieselben Körper, dieselben Volumen
  expect(await koerperIds(s.seite)).toEqual(teile);
  expect(await stand(s.seite)).toEqual(vorher);
  // und ein neuer Befehl rechnet
  await quader(s.seite, 10, 10, 10, 100, 100);
  expect(await stand(s.seite)).toEqual([1000, 1000, 4000]);
  expect(await quaderVolumen(s.seite)).toBeCloseTo(10 * 20 * 30, 6);
});

// ── Oberfläche abgestürzt ────────────────────────────────────────────────────────────────────────────────────────
type Szene = { objekte: { id: string; art: string; handle: number | null }[]; auswahl: { objekte: string[]; teile: { art: string }[] }; befehl: string | null; hinweis: string | null };
const szene = (seite: Page) => fw(seite, (f) => f.szene()) as Promise<Szene>;

// Quader b × t × h mit der Ecke bei (x, y, 0): Leertaste, „quader“, dann die Felder tippen (wie e2e/absturz.spec.ts)
async function quader(seite: Page, b: number, t: number, h: number, x = 0, y = 0) {
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("Space");
  await seite.keyboard.type("quader");
  await seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene(seite)).befehl).toBe("koerper.quader");
  for (const [werte, weiter] of [[[String(x), String(y)], "Gegenecke"], [[String(b), String(t)], "Höhe"], [[String(h)], ""]] as const) {
    for (const [i, w] of werte.entries()) {
      if (i) await seite.keyboard.press("Tab");
      await seite.keyboard.type(w);
    }
    await seite.keyboard.press("Enter");
    if (weiter) await expect.poll(async () => (await szene(seite)).hinweis ?? "").toContain(weiter);
  }
  await fw(seite, (f) => f.untaetig());
}

const koerperIds = async (seite: Page) => (await szene(seite)).objekte.filter((o) => o.art === "koerper").map((o) => o.id);
// (die Id geht als Argument in die Seite – eine Variable des Tests gibt es dort nicht)
const koerperVolumen = (seite: Page, id: string) =>
  seite.evaluate(async (id) => {
    const f = window.__fw!;
    const o = (f.szene() as unknown as Szene).objekte.find((x) => x.id === id);
    return (await f.kern!.anfrage("info", { handle: o!.handle as number })).volumen;
  }, id) as Promise<number>;

// Ein Befehl über die Befehlssuche (Leertaste, Name, Enter)
async function befehlStarten(seite: Page, name: string, id: string) {
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("Space");
  await seite.keyboard.type(name);
  await seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene(seite)).befehl).toBe(id);
}

// Stand der Szene als Zahlen: die Volumina aller Körper (aufsteigend, auf 1e-6 mm³ gerundet), gelesen vom Kern. Zwei
// Stände sind gleich, wenn Anzahl und Volumen der Körper übereinstimmen.
const stand = (seite: Page) =>
  seite.evaluate(async () => {
    const f = window.__fw!;
    const z = f.szene() as unknown as { objekte: { art: string; handle: number | null }[] };
    const v: number[] = [];
    for (const o of z.objekte) if (o.art === "koerper" && o.handle !== null) v.push(Math.round((await f.kern!.anfrage("info", { handle: o.handle })).volumen * 1e6) / 1e6);
    return v.sort((a, b) => a - b);
  });

// Strg+Z / Strg+Y über die Ansicht, dann warten, bis die Szene ruht
async function zurueck(seite: Page, taste: "Control+z" | "Control+y") {
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press(taste);
  await fw(seite, (f) => f.untaetig());
}

// Ein kleiner Verlauf in der laufenden App: Quader A (40 × 40 × 20), Quader B (20 × 20 × 30 bei 10/10), B von A abziehen,
// die vordere obere Kante von A runden (r 4). Gibt den Stand nach jedem Schritt zurück (zuerst die leere Szene).
async function verlaufBauen(seite: Page): Promise<number[][]> {
  const staende = [await stand(seite)];
  await quader(seite, 40, 40, 20);
  staende.push(await stand(seite));
  await quader(seite, 20, 20, 30, 10, 10);
  staende.push(await stand(seite));
  const [a, b] = await koerperIds(seite);
  await seite.keyboard.press("Escape");
  await seite.getByTestId(`outliner-${a}`).click();
  await seite.getByTestId(`outliner-${b}`).click({ modifiers: ["Shift"] });
  await expect.poll(async () => (await szene(seite)).auswahl.objekte).toEqual([a, b]);
  await befehlStarten(seite, "abziehen", "koerper.abziehen");
  await fw(seite, (f) => f.untaetig());
  staende.push(await stand(seite));
  // Kanten-Modus (3), die Kante bei (20, 0, 20) anklicken, Rundung mit Radius 4
  await seite.keyboard.press("Escape");
  await seite.keyboard.press("3");
  const p = (await seite.evaluate(() => window.__fw!.welt2bild([20, 0, 20])))!;
  await seite.mouse.move(p.x + 3, p.y + 3);
  await seite.mouse.move(p.x, p.y);
  await seite.mouse.down();
  await seite.mouse.up();
  await expect.poll(async () => (await szene(seite)).auswahl).toMatchObject({ teile: [{ art: "kante" }] });
  await befehlStarten(seite, "rundung", "bearbeiten.rundung");
  await seite.keyboard.type("4");
  await seite.keyboard.press("Enter");
  await fw(seite, (f) => f.untaetig());
  staende.push(await stand(seite));
  return staende;
}

// Autosave alle 30 s (das kürzeste Intervall), ein Quader – ungespeichert; wartet, bis die Sicherung liegt, und gibt sie zurück
async function quaderMitAutosave(seite: Page, o: string): Promise<Buffer> {
  const laufend = join(o, "autosave", "projekt.3mf");
  await seite.mouse.click(700, 500);
  await seite.keyboard.press("Control+,");
  await expect(seite.getByTestId("einstellungen")).toBeVisible();
  await seite.getByTestId("einst-autosaveMinuten").fill("0,5");
  await seite.getByTestId("einstellungen-zu").click();
  await expect(seite.getByTestId("einstellungen")).toHaveCount(0);
  await quader(seite, 20, 20, 10);
  await expect.poll(() => existsSync(laufend) && existsSync(join(o, "autosave", "info.json")), { timeout: 120_000, intervals: [1000] }).toBe(true);
  return readFileSync(laufend);
}

// Die beiseitegelegte Sicherung (autosave-vorher/1) ist die von vorher; das Startfenster (Datei → Neu, Strg+N – im
// Testmodus öffnet es sich nicht von selbst) bietet sie an, „Wiederherstellen“ bringt den Quader zurück
async function angebotWiederherstellen(app: ElectronApplication, o: string, sicherung: Buffer, volumen: number) {
  const wartend = join(o, "autosave-vorher", "1", "projekt.3mf");
  await expect.poll(() => existsSync(wartend), { timeout: 15_000 }).toBe(true);
  expect(readFileSync(wartend).equals(sicherung)).toBe(true);
  await inSeite(app, "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', ctrlKey: true, bubbles: true })), true");
  await bis(() => inSeite<string>(app, "document.querySelector('[data-testid=\"start-wiederherstellen\"]')?.textContent ?? ''"), (t) => t.includes("1 Objekte"), "Angebot im Startfenster", 15_000);
  await inSeite(app, "[...document.querySelectorAll('[data-testid=\"start-wiederherstellen\"] button')].find((b) => b.textContent.includes('Wiederherstellen')).click(), true");
  const koerper = await bis(
    () => inSeite<{ art: string; handle: number | null }[]>(app, "window.__fw.szene().objekte.filter((o) => o.art === 'koerper')"),
    (k) => k.length === 1,
    "Quader wiederhergestellt",
    30_000,
  );
  expect(await inSeite<number>(app, `window.__fw.kern.anfrage("info", { handle: ${koerper[0].handle} }).then((i) => i.volumen)`)).toBeCloseTo(volumen, 6);
}

// JavaScript in der Seite über den Hauptprozess – auch nach einem Absturz des Renderers. Läuft die Seite nicht (tot oder
// noch am Laden), wird executeJavaScript nie erfüllt: darum eine Frist im Hauptprozess, damit das Warten (`bis`) weiterläuft
const inSeite = <T>(app: ElectronApplication, js: string) =>
  app.evaluate(
    ({ BrowserWindow }, js) =>
      Promise.race([
        BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(js),
        new Promise((_, nein) => setTimeout(() => nein(new Error("die Seite antwortet nicht")), 5_000)),
      ]),
    js,
  ) as Promise<T>;
const fensterStand = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    return { url: wc.getURL(), weg: wc.isCrashed(), laedt: wc.isLoading() };
  });

const crashen = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
const protokollText = (o: string) => (existsSync(join(o, "formwerk.log")) ? readFileSync(join(o, "formwerk.log"), "utf8") : "");
const neuGeladen = (f: { weg: boolean; laedt: boolean; url: string }) => !f.weg && !f.laedt && /formwerk2\.html$/.test(f.url);
const oberflaecheBereit = (app: ElectronApplication) =>
  bis(() => inSeite<boolean>(app, "!!window.__fw?.kern && !!document.querySelector('[data-testid=\"kern-status\"]')?.textContent?.includes('Kern bereit')"), (x) => x, "Oberfläche bereit", 60_000);

test("Oberfläche abgestürzt (forcefullyCrashRenderer): main.cjs lädt sie neu, sie sagt warum, und der Autosave von vorher wird zum Wiederherstellen angeboten", async () => {
  test.setTimeout(300_000);
  const o = neuerOrdner();
  const s = await starten(o);
  // Vorher ein gesicherter Körper (Autosave alle 30 s) – ungespeichert
  const sicherung = await quaderMitAutosave(s.seite, o);

  // Absturz der Oberfläche – der Hauptprozess lebt weiter
  await crashen(s.app);
  await bis(() => fensterStand(s.app), neuGeladen, "neu geladen", 60_000);
  await oberflaecheBereit(s.app);

  // Grund sichtbar und im Protokoll
  const meldung = await bis(() => inSeite<string>(s.app, "document.querySelector('.meldung2')?.textContent ?? ''"), (t) => t.length > 0, "Meldung", 30_000);
  expect(meldung).toMatch(/^Die Oberfläche ist ausgefallen \((abgestürzt|von außen beendet)\) und wurde neu geladen\. Was automatisch gesichert war, lässt sich im Startfenster wiederherstellen\.$/);
  const protokoll = protokollText(o);
  expect(protokoll).toMatch(/\[absturz\] (crashed|killed)/);
  expect(protokoll).toContain("Oberfläche wird neu geladen (1. Mal in 60 s)");
  expect(protokoll).toMatch(/\[Oberfläche\] neu geladen: (crashed|killed), 1\. Mal/);

  // Der Autosave der abgestürzten Oberfläche wartet beiseitegelegt und wird angeboten; Wiederherstellen bringt den Quader
  // zurück (die neue Szene ist leer – keine Nachfrage)
  await angebotWiederherstellen(s.app, o, sicherung, 20 * 20 * 10);
  // Die Seite ist dahin, das Fenster nicht: Beenden über die App (afterEach)
});

// Vier Abstürze in Folge (höchstens 3-mal in 60 s lädt main.cjs neu): der vierte bringt die echte data:-Fehlerseite.
// Nach jedem Absturz erst die Meldung im Protokoll, dann die neue Oberfläche (Prozess lebt wieder), dann der nächste.
async function bisZurFehlerseite(app: ElectronApplication, o: string) {
  for (let i = 1; i <= 4; i++) {
    await crashen(app);
    if (i < 4) {
      await bis(async () => protokollText(o), (t) => t.includes(`Oberfläche wird neu geladen (${i}. Mal in 60 s)`), `Neuladen Nr. ${i}`, 30_000);
      await bis(() => fensterStand(app), (f) => !f.weg && /formwerk2\.html$/.test(f.url), `Oberfläche Nr. ${i} läuft wieder`, 60_000);
    }
  }
  await bis(() => fensterStand(app), (f) => !f.weg && !f.laedt && f.url.startsWith("data:text/html"), "Fehlerseite", 60_000);
  expect(protokollText(o)).toContain("4. Ausfall in 60 s – Fehlerseite statt Neuladen");
}
const fehlerseiteLink = (app: ElectronApplication, aktion: "neu" | "protokoll" | "beenden") =>
  inSeite(app, `document.querySelector('a[href$="/fehlerseite/${aktion}"]').click(), true`);

test("Oberfläche stürzt viermal ab: die Fehlerseite steht (kein Neuladen in Schleife), „Protokoll öffnen“ und „Noch einmal versuchen“ tun, was sie sagen – die Sicherung von vorher wird angeboten", async () => {
  test.setTimeout(420_000);
  const o = neuerOrdner();
  const s = await starten(o);
  const sicherung = await quaderMitAutosave(s.seite, o);

  await bisZurFehlerseite(s.app, o);
  expect(await inSeite<string>(s.app, "document.querySelector('h1').textContent")).toBe("Die Oberfläche von Formwerk stürzt immer wieder ab");
  expect(await inSeite<string>(s.app, "[...document.querySelectorAll('nav a')].map((a) => a.textContent).join('|')")).toBe("Noch einmal versuchen|Protokoll öffnen|Beenden");
  // sie lädt nicht von selbst neu
  await new Promise((r) => setTimeout(r, 2000));
  expect((await fensterStand(s.app)).url).toMatch(/^data:text\/html/);

  // „Protokoll öffnen“: im Testmodus startet Formwerk kein fremdes Programm, es vermerkt das (die Fehlerseite bleibt)
  await fehlerseiteLink(s.app, "protokoll");
  await bis(async () => protokollText(o), (t) => t.includes("[protokoll] Testmodus, nicht geöffnet:"), "Protokoll geöffnet", 15_000);
  expect((await fensterStand(s.app)).url).toMatch(/^data:text\/html/);

  // „Noch einmal versuchen“: die Oberfläche lädt, sagt warum, und die Sicherung wird angeboten
  await fehlerseiteLink(s.app, "neu");
  await bis(() => fensterStand(s.app), neuGeladen, "Oberfläche nach „Noch einmal versuchen“", 60_000);
  await oberflaecheBereit(s.app);
  const meldung = await bis(() => inSeite<string>(s.app, "document.querySelector('.meldung2')?.textContent ?? ''"), (t) => t.length > 0, "Meldung", 30_000);
  // nach dem vierten Absturz nennt die Meldung auch die Häufung („zum 4. Mal in kurzer Zeit“)
  expect(meldung).toMatch(/^Die Oberfläche ist ausgefallen \((abgestürzt|von außen beendet)(, zum \d+\. Mal in kurzer Zeit)?\) und wurde neu geladen\./);
  await angebotWiederherstellen(s.app, o, sicherung, 20 * 20 * 10);
});

test("Oberfläche stürzt viermal ab: „Beenden“ auf der Fehlerseite beendet Formwerk", async () => {
  test.setTimeout(240_000);
  const o = neuerOrdner();
  const s = await starten(o);
  await bisZurFehlerseite(s.app, o);
  const zu = s.app.waitForEvent("close", { timeout: 30_000 });
  await fehlerseiteLink(s.app, "beenden");
  await zu;
});
