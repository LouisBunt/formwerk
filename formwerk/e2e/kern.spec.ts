import { expect, test } from "@playwright/test";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, extname, resolve } from "node:path";
import { createServer } from "node:http";
import { appStarten, fw, type Sitzung } from "./app.ts";

// Ohne nativen Kern (CI: FORMWERK_OHNE_NATIV=1) entfallen die Tests des Kern-Hosts – die App rechnet dann mit WASM.
// Der Browser-Test (WASM-Worker ohne Preload) braucht keinen nativen Kern und läuft immer.
const OHNE_NATIV = process.env.FORMWERK_OHNE_NATIV === "1";
const GRUND = "nativer Kern nicht gebaut (FORMWERK_OHNE_NATIV=1)";

let s: Sitzung;
test.beforeAll(async () => {
  s = await appStarten();
  await s.seite.waitForFunction(() => !!window.__fw?.kern);
});
test.afterAll(async () => { await s?.beenden(); });

test("Port: nativ, Rundung, TypedArrays, Fortschritt und Roundtrip", async () => {
  test.skip(OHNE_NATIV, GRUND);
  const r = await fw(s.seite, async f => {
    const k = f.kern!;
    const status = await k.anfrage("status", {});
    const zeiten = [];
    for (let i = 0; i < 30; i++) {
      const t = performance.now();
      await k.anfrage("status", {});
      zeiten.push(performance.now() - t);
    }
    const q = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [40, 30, 20] } })).koerper;
    const info = await k.anfrage("info", { handle: q });
    const e = info.kanten.find(e => Math.abs(e.a[2] - e.b[2]) > 19)!;
    const fortschritt: number[] = [];
    const r = await k.anfrage("rundung", { koerper: q, kanten: [e.tag], radius: 5 }, { onFortschritt: p => fortschritt.push(p) });
    const n = await k.anfrage("tessellieren", { handle: r.koerper, qualitaet: "anzeige" });
    return {
      status, ms: zeiten.sort((a, b) => a - b)[15], fortschritt,
      volumen: (await k.anfrage("info", { handle: r.koerper })).volumen,
      typisiert: n.positionen instanceof Float32Array && n.indizes instanceof Uint32Array,
      dreiecke: n.indizes.length / 3,
    };
  });
  expect(r.status.kern).toBe("nativ");
  // Der Kern-Host ist abgeschottet: kein Prozessstart, kein Netz, kein Verbinden, Schreiben nur in seinen Ordnern, Lesen
  // nur dort und bei System und Programm
  if (process.platform === "linux") {
    expect(r.status.abschottung).toMatchObject({ noNewPrivs: true, seccomp: true, lesen: true, probe: { prozess: "gesperrt", netz: "gesperrt", verbinden: "gesperrt", datagramm: "gesperrt", signal: "gesperrt", prozessinfo: "gesperrt", rechte: "gesperrt", schreiben: "gesperrt", lesen: "gesperrt" } });
    expect(r.status.abschottung?.landlock ?? 0).toBeGreaterThanOrEqual(1);
  }
  expect(r.typisiert).toBe(true);
  expect(r.dreiecke).toBeGreaterThan(12);
  expect(r.volumen).toBeCloseTo(24000 - (25 - Math.PI * 25 / 4) * 20, 5);
  expect(r.fortschritt.at(-1)).toBe(1);
  console.log(`Port status Roundtrip Median: ${r.ms.toFixed(3)} ms`);
});

test("Abbruch vorab, während Anfrage und spät: keine Ergebnis-Handles", async () => {
  test.skip(OHNE_NATIV, GRUND);
  const r = await fw(s.seite, async f => {
    const k = f.kern!;
    await k.anfrage("aufraeumen", { lebend: [] });
    const codes: string[] = [];
    for (const vorab of [true, false]) {
      const ac = new AbortController();
      if (vorab) ac.abort();
      const p = k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 20, 30] } }, { signal: ac.signal });
      ac.abort();
      try { await p; } catch (e) { codes.push((e as { code: string }).code); }
    }
    // Abbruch im Fortschritts-Callback: das Ergebnis ist schon unterwegs zum Renderer.
    const ac = new AbortController();
    try {
      await k.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 5 } }, {
        signal: ac.signal, onFortschritt: () => ac.abort(),
      });
    } catch (e) { codes.push((e as { code: string }).code); }
    await new Promise(r => setTimeout(r, 50));
    return { codes, status: await k.anfrage("status", {}), offen: (k as { offen?: number }).offen };
  });
  expect(r.codes).toEqual(["abgebrochen", "abgebrochen", "abgebrochen"]);
  expect(r.status.handles).toBe(0);
  expect(r.offen).toBe(0);
});

test("kill -9: bestätigte Handles + Tags bleiben, offene Anfragen scheitern, Neustart < 3 s", async () => {
  test.skip(OHNE_NATIV, GRUND);
  const vorher = await fw(s.seite, async f => {
    const k = f.kern!;
    await k.anfrage("aufraeumen", { lebend: [] });
    const q = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [30, 20, 10] } })).koerper;
    const info = await k.anfrage("info", { handle: q });
    const tags = info.kanten.filter(e => Math.abs(e.mitte[2] - 10) < 1e-6).map(e => e.tag);
    const h = (await k.anfrage("rundung", { koerper: q, kanten: tags, radius: 2 })).koerper;
    const ungesichert = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 3 } })).koerper;
    const verlorenInfo = await k.anfrage("info", { handle: ungesichert });
    const letzterTag = Math.max(...verlorenInfo.flaechen.map(f => f.tag), ...verlorenInfo.kanten.map(e => e.tag));
    await k.anfrage("sichern", { handles: [h] });
    const vorher = await k.anfrage("info", { handle: h });
    (window as unknown as { k2daten: unknown }).k2daten = { h, ungesichert, vorher, neustarts: 0, fehler: [] };
    (k as unknown as { onNeustart: () => void }).onNeustart = () => {
      const d = (window as unknown as { k2daten: { neustarts: number; zeit: number } }).k2daten;
      d.neustarts++; d.zeit = performance.now();
    };
    return { h, ungesichert, vorher, letzterTag };
  });
  const ordner = await s.app.evaluate(({ app }) => app.getPath("userData"));
  const journal = JSON.parse(readFileSync(join(ordner, "sitzung", "journal.json"), "utf8"));
  expect(Object.keys(journal.shapes)).toEqual([String(vorher.h)]);
  expect(readdirSync(join(ordner, "sitzung")).some(n => n.endsWith(".brep"))).toBe(true);
  // Viele serielle Port-Anfragen sind beim SIGKILL garantiert noch offen; Ablehnungen sofort behandeln.
  await s.seite.evaluate(() => {
    const d = (window as unknown as { k2daten: { start: number; fehler: string[] } }).k2daten;
    d.start = performance.now();
    for (let i = 0; i < 100; i++) {
      void window.__fw!.kern!.anfrage("status", {}).catch(e => d.fehler.push(e.code));
    }
  });
  await s.app.evaluate(({ app }) => {
    const pid = (app as unknown as { formwerkKern: { pid: number } }).formwerkKern.pid;
    process.kill(pid, "SIGKILL");
  });
  await s.seite.waitForFunction(() => (window as unknown as { k2daten: { neustarts: number } }).k2daten.neustarts === 1, null, { timeout: 3000 });
  const nachher = await fw(s.seite, async f => {
    const d = (window as unknown as { k2daten: { h: number; ungesichert: number; zeit: number; start: number; fehler: string[] } }).k2daten;
    const info = await f.kern!.anfrage("info", { handle: d.h });
    let verloren;
    try { await f.kern!.anfrage("info", { handle: d.ungesichert }); } catch (e) { verloren = (e as { code: string }).code; }
    const neu = (await f.kern!.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [1, 1, 1] } })).koerper;
    const neuInfo = await f.kern!.anfrage("info", { handle: neu });
    const ersterTag = Math.min(...neuInfo.flaechen.map(f => f.tag), ...neuInfo.kanten.map(e => e.tag));
    return { info, verloren, neu, ersterTag, ms: d.zeit - d.start, fehler: d.fehler, offen: (f.kern as { offen?: number }).offen };
  });
  // BinBRep erhält Geometrie und Tags; OCCT normalisiert dabei einzelne Rundungsparameter um ~1e-15.
  expect(nachher.info.volumen).toBeCloseTo(vorher.vorher.volumen, 8);
  expect(nachher.info.flaechen.map(f => f.tag)).toEqual(vorher.vorher.flaechen.map(f => f.tag));
  expect(nachher.info.kanten.map(e => e.tag)).toEqual(vorher.vorher.kanten.map(e => e.tag));
  for (let i = 0; i < nachher.info.flaechen.length; i++) {
    expect(nachher.info.flaechen[i].flaeche).toBeCloseTo(vorher.vorher.flaechen[i].flaeche, 8);
    for (let j = 0; j < 3; j++) expect(nachher.info.flaechen[i].mitte[j]).toBeCloseTo(vorher.vorher.flaechen[i].mitte[j], 8);
  }
  expect(nachher.verloren).toBe("nicht_gefunden");
  expect(nachher.neu).toBeGreaterThan(vorher.ungesichert);
  expect(nachher.ersterTag).toBeGreaterThan(vorher.letzterTag);
  expect(nachher.fehler).toContain("kern_abgestuerzt");
  expect(nachher.offen).toBe(0);
  expect(nachher.ms).toBeLessThan(3000);
  console.log(`Kern-Neustart samt Shape/Tags: ${nachher.ms.toFixed(1)} ms`);
  await fw(s.seite, f => f.kern!.anfrage("aufraeumen", { lebend: [] }));
  const leer = JSON.parse(readFileSync(join(ordner, "sitzung", "journal.json"), "utf8"));
  expect(leer.shapes).toEqual({});
  expect(readdirSync(join(ordner, "sitzung")).filter(n => n.endsWith(".brep"))).toEqual([]);
});

test("Neuladen bekommt einen neuen Port und normalen Startstatus", async () => {
  test.skip(OHNE_NATIV, GRUND);
  await s.seite.reload();
  await s.seite.waitForFunction(() => !!window.__fw?.kern);
  expect((await fw(s.seite, f => f.kern!.anfrage("status", {}))).kern).toBe("nativ");
});

test("fremde Herkunft bekommt keinen Kern-Port", async () => {
  test.skip(OHNE_NATIV, GRUND);
  const ok = await s.seite.evaluate(async () => {
    let port = false;
    const frame = document.createElement("iframe");
    frame.sandbox.add("allow-scripts");
    frame.srcdoc = `<script>window.parent.postMessage({formwerkKern:'verbinden'}, '*')</script>`;
    const listener = (e: MessageEvent) => { if (e.ports.length) port = true; };
    window.addEventListener("message", listener);
    document.body.append(frame);
    await new Promise(r => setTimeout(r, 100));
    frame.remove(); window.removeEventListener("message", listener);
    return !port;
  });
  expect(ok).toBe(true);
});

test("Browser: derselbe Client vor WASM-Worker, Abbruch verwirft Handles", async () => {
  const dist = process.env.FORMWERK_DIST ? `${resolve(process.env.FORMWERK_DIST)}/` : new URL("../dist/", import.meta.url).pathname; // wie electron/main.cjs
  const startDatei = readdirSync(join(dist, "assets")).find(n => /^kernstart-.*\.js$/.test(n))!; // eigener Einstieg (vite.config.ts), Exporte bleiben erhalten
  // Eine Seite ohne Preload entspricht npm run web. Gebaute Modul-Worker + WASM werden über HTTP geladen.
  const server = createServer((req, res) => {
    if (req.url === "/") { res.setHeader("content-type", "text/html"); res.end("<!doctype html><title>Kern Webtest</title>"); return; }
    try {
      const datei = join(dist, new URL(req.url!, "http://localhost").pathname);
      res.setHeader("content-type", extname(datei) === ".wasm" ? "application/wasm" : "text/javascript");
      res.end(readFileSync(datei));
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const neu = s.app.waitForEvent("window");
  await s.app.evaluate(({ BrowserWindow }, url) => {
    // Eigene Sitzung: die der App lädt seit den Plugin-Zellen nur noch Eigenes (app:, electron/zelle.cjs ladenErlaubt) –
    // eine http-Seite wie hier käme in der Standard-Sitzung zu Recht nie an
    const w = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, partition: "kern-webtest" } });
    void w.loadURL(url);
  }, `http://127.0.0.1:${port}/`);
  const seite = await neu;
  try {
    await seite.waitForURL(`http://127.0.0.1:${port}/`);
    const r = await seite.evaluate(async datei => {
      const { kernStarten } = await import(`/assets/${datei}`);
      const k = await kernStarten();
      const status = await k.anfrage("status", {});
      const q = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 20, 30] } })).koerper;
      const info = await k.anfrage("info", { handle: q });
      const n = await k.anfrage("tessellieren", { handle: q, qualitaet: "anzeige" });
      const gesichert = await k.anfrage("sichern", { handles: [q] });
      const s = await k.anfrage("schreiben", { handle: q });
      const maxTag = Math.max(...info.flaechen.map((f: { tag: number }) => f.tag), ...info.kanten.map((e: { tag: number }) => e.tag));
      const teil = await k.anfrage("lesen", {
        daten: s.daten, format: s.format,
        flaechenTags: info.flaechen.map((_: unknown, i: number) => maxTag + 7 + i),
      });
      const ti = await k.anfrage("info", { handle: teil.handle });
      const teilTags = [...ti.flaechen, ...ti.kanten].map((e: { tag: number }) => e.tag);
      const eindeutig = new Set(teilTags).size === teilTags.length;
      await k.anfrage("aufraeumen", { lebend: [q] });
      const codes: string[] = [];
      for (const spaet of [false, true]) {
        const ac = new AbortController();
        const p = k.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 5 } }, {
          signal: ac.signal, ...(spaet ? { onFortschritt: () => ac.abort() } : {}),
        });
        if (!spaet) ac.abort();
        try { await p; } catch (e) { codes.push((e as { code: string }).code); }
      }
      const nachher = await k.anfrage("status", {});
      const gleich = k === await kernStarten();
      k.ausgefallen();
      return { status, volumen: info.volumen, typisiert: n.positionen instanceof Float32Array, codes, nachher, gleich, gesichert, eindeutig };
    }, startDatei);
    expect(r.status.kern).toBe("wasm");
    expect(r.volumen).toBeCloseTo(6000, 8);
    expect(r.typisiert).toBe(true);
    expect(r.codes).toEqual(["abgebrochen", "abgebrochen"]);
    expect(r.nachher.handles).toBe(1);
    expect(r.gesichert.gesichert).toBe(1);
    expect(r.gleich).toBe(true);
    expect(r.eindeutig).toBe(true);
  } finally {
    await seite.close();
    await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
  }
});

test("normales Beenden leert den Sitzungsordner", async () => {
  test.skip(OHNE_NATIV, GRUND);
  const ordner = await s.app.evaluate(({ app }) => app.getPath("userData"));
  await fw(s.seite, async f => {
    const q = (await f.kern!.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 10, 10] } })).koerper;
    await f.kern!.anfrage("rundung", { koerper: q, kanten: [9999999], radius: 1 }).catch(() => {});
  });
  const repros = join(ordner, "kern-repros");
  const repro = readdirSync(repros).map(n => JSON.parse(readFileSync(join(repros, n), "utf8")))
    .find(r => r.anfrage?.art === "rundung");
  expect(repro.eingaben[0].format).toBe("brep-bin");
  expect(Buffer.from(repro.eingaben[0].daten.base64, "base64").length).toBeGreaterThan(100);
  expect(repro.eingaben[0].flaechenTags).toHaveLength(6);
  await s.app.close();
  expect(existsSync(join(ordner, "sitzung"))).toBe(false);
  expect(existsSync(repros)).toBe(true);
  // beenden() aus e2e/app.ts räumt anschließend den Test-Nutzerordner auf.
});
