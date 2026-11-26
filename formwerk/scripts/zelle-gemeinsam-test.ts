// Die gemeinsame Zelle der mitgelieferten Plugins: die mitgelieferten laden auf einem Host
// (app://zelle--mitgeliefert) und damit in einem Prozess – jedes in seinem eigenen iframe mit eigenem Worker –, selbst
// geholte behalten je Plugin ihren eigenen Host. Hier ohne Electron:
//   1. die Hauptprozess-Seite (electron/zelle.cjs): der gemeinsame Host bekommt dieselbe Seite, dieselbe CSP und
//      dieselben Wachen wie jeder Zellen-Host, und keine Plugin-Id führt zu ihm;
//   2. der Wirt (src/plugins/wirt.ts) mit einer Chromium-Attrappe: ein iframe lädt die Zellen-Seite (gespielt wie
//      electron/zelle/zelle.js, die Laufzeit der Zelle echt), Rahmen desselben Hosts teilen sich einen Prozess
//      (gemessen, docs/plugins.md#abschottung), ein Prozess kann sterben. Geprüft: Host je Plugin, eigener
//      iframe und Kanal je Plugin, Hänger, Neustart und Startgrenze je Plugin, Tod des gemeinsamen Prozesses, kein
//      Code-Tausch bei mitgelieferten.
// Dass Chromium die Rahmen wirklich so auf Prozesse verteilt, misst e2e/messung-plugins.spec.ts im echten Electron.
//   node scripts/zelle-gemeinsam-test.ts           (FW_NUR=<Teil des Namens>: nur passende Tests)
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as wirt from "../src/plugins/wirt.ts";
import type { Zelle, ZellenPlugin } from "../src/plugins/wirt.ts";

const require = createRequire(import.meta.url);
const WURZEL = join(dirname(fileURLToPath(import.meta.url)), "..");
const ZELLE_ORDNER = join(WURZEL, "electron", "zelle");

interface ZelleCjs {
  PLUGIN_ID: RegExp;
  GEMEINSAMER_HOST?: string;
  zellenCsp(host: string, devUrl?: string): string;
  protokollHandler(o: { dist: string; devUrl?: string }): (anfrage: { url: string; method?: string }) => Promise<Response>;
  ladenErlaubt(url: string, devUrl?: string): boolean;
  rechtErlaubt(recht: string, url: string | undefined, hauptrahmen: boolean | undefined, devUrl?: string): boolean;
  rahmenErlaubt(ziel: string, bisher: string): boolean;
  wachenAufstellen(o: { app: unknown; session: unknown; devUrl?: string }): void;
}
const zelleCjs = require("../electron/zelle.cjs") as ZelleCjs;
const regalCjs = require("../electron/plugin-regal.cjs") as { idGut(id: unknown): boolean };
console.warn = () => {}; // „Plugin … gestört“ – in diesen Tests gewollt

const NUR = process.env.FW_NUR;
let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
  if (NUR && !name.includes(NUR)) return;
  await f();
  n++;
  console.log(`✓ ${name}`);
};
type Fehlschlag = Error & { code?: string };
async function scheitert(p: Promise<unknown>): Promise<Fehlschlag> {
  try {
    await p;
  } catch (e) {
    return e as Fehlschlag;
  }
  return assert.fail("hätte scheitern müssen");
}
// Nachrichten über MessagePorts kommen erst in einer späteren Runde der Ereignisschleife an
async function bis(f: () => boolean, text: string, ms = 5000): Promise<void> {
  const ende = Date.now() + ms;
  while (!f()) {
    if (Date.now() > ende) assert.fail(`Zeit um: ${text}`);
    await new Promise((ja) => setTimeout(ja, 2));
  }
}

const G = "zelle--mitgeliefert";
const SEITE = `app://${G}/zelle.html`;
const CSP = `sandbox allow-scripts; default-src 'none'; script-src app://${G} blob:; worker-src blob:; frame-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors app://bundle`;

// ── 1. Hauptprozess (electron/zelle.cjs) ──

await test("Hauptprozess: der gemeinsame Host liefert die Zellen-Seite wie jeder Zellen-Host – Zellen-CSP als Header, kein Bundle, nur genau dieser Host", async () => {
  const dist = mkdtempSync(join(tmpdir(), "formwerk-zelle-gemeinsam-"));
  writeFileSync(join(dist, "formwerk2.html"), "<!doctype html><title>Probe</title>");
  try {
    const holen = async (url: string, method = "GET", devUrl?: string) => {
      const r = await zelleCjs.protokollHandler({ dist, devUrl })({ url, method });
      return { status: r.status, kopf: Object.fromEntries(r.headers), text: await r.text() };
    };
    const seite = await holen(SEITE);
    assert.equal(seite.status, 200, "die Zellen-Seite auf dem gemeinsamen Host");
    assert.equal(seite.text, readFileSync(join(ZELLE_ORDNER, "zelle.html"), "utf8"));
    assert.equal(seite.kopf["content-security-policy"], CSP);
    assert.equal(seite.kopf["content-type"], "text/html; charset=utf-8");
    assert.equal(seite.kopf["x-content-type-options"], "nosniff");
    assert.equal(seite.kopf["x-frame-options"], undefined, "die Zelle wird eingerahmt – vom Bundle");
    // Dieselbe CSP wie auf einem eigenen Host, nur mit dem gemeinsamen Host darin
    assert.equal(CSP, zelleCjs.zellenCsp("zelle-vase").replace("app://zelle-vase", `app://${G}`));
    for (const datei of ["laufzeit.js", "zelle.js"]) {
      const r = await holen(`app://${G}/${datei}`);
      assert.equal(r.status, 200, datei);
      assert.equal(r.kopf["content-security-policy"], CSP, datei);
      assert.match(r.kopf["content-type"], /^text\/javascript/, datei);
      assert.equal(r.text, readFileSync(join(ZELLE_ORDNER, datei), "utf8"), datei);
    }
    // Plugin-Code und Bundle liegen nie auf einem Zellen-Host; die Zellen-CSP steht auch auf jeder Absage
    for (const [url, status] of [[`app://${G}/formwerk2.html`, 404], [`app://${G}/%2e%2e/zelle.cjs`, 404], [`app://${G}/..%2fzelle.cjs`, 404], [`app://${G}/plugin.js`, 404], [`app://${G}/`, 403], [`app://${G}/a%00b`, 400]] as const) {
      const r = await holen(url);
      assert.equal(r.status, status, url);
      assert.equal(r.kopf["content-security-policy"], CSP, `CSP auch im Fehlerfall: ${url}`);
    }
    assert.equal((await holen(SEITE, "POST")).status, 405, "nur lesen");
    assert.match((await holen(SEITE, "GET", "http://localhost:5173/")).kopf["content-security-policy"], /frame-ancestors app:\/\/bundle http:\/\/localhost:5173$/);
    // Nur genau dieser Host kommt zu den Zellen-Hosts dazu: seine Nachbarn sind unbekannt (Bundle-Header, keine Zellen-CSP)
    for (const host of ["zelle---mitgeliefert", "zelle--mitgeliefert-x", "zelle--mitgeliefert2", "zelle--anders", "zelle--", "mitgeliefert", "zelle-mitgeliefert-", "x.zelle--mitgeliefert"]) {
      const r = await holen(`app://${host}/zelle.html`);
      assert.equal(r.status, 404, host);
      assert.equal(r.kopf["content-security-policy"], "frame-ancestors 'none'", host);
    }
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

await test("Hauptprozess: für den gemeinsamen Host gelten dieselben Wachen – Rahmen nur frisch und direkt unter der App, kein Wandern hinein oder hinaus, keine Rechte, kein Netz", () => {
  assert.equal(zelleCjs.rahmenErlaubt(SEITE, ""), true, "frische Zelle");
  assert.equal(zelleCjs.rahmenErlaubt(SEITE, "about:blank"), true);
  for (const [ziel, bisher, was] of [
    [SEITE, SEITE, "lädt sich neu"],
    [SEITE, "app://zelle-vase/zelle.html", "eine selbst geholte wandert in den gemeinsamen Host"],
    ["app://zelle-vase/zelle.html", SEITE, "eine mitgelieferte wandert hinaus"],
    [SEITE, "chrome-error://chromewebdata/", "tote Zelle: der Wirt nimmt einen frischen Rahmen"],
    [SEITE, "app://bundle/formwerk2.html", "aus dem Bundle"],
  ]) assert.equal(zelleCjs.rahmenErlaubt(ziel, bisher), false, was);
  for (const ziel of [`app://${G}/zelle.js`, `app://${G}/laufzeit.js`, `${SEITE}?x`, `${SEITE}#x`, `app://${G}/anders.html`, `app://${G}.example.com/zelle.html`, "app://zelle---mitgeliefert/zelle.html", "app://zelle--mitgeliefert-x/zelle.html", "app://zelle--anders/zelle.html"]) {
    assert.equal(zelleCjs.rahmenErlaubt(ziel, ""), false, ziel);
  }
  for (const recht of ["clipboard-sanitized-write", "fullscreen", "media", "geolocation"]) for (const haupt of [true, false]) assert.equal(zelleCjs.rechtErlaubt(recht, SEITE, haupt), false, `${recht}, Hauptrahmen ${haupt}`);

  // Die Wachen im Ganzen, wie electron/main.cjs sie aufstellt – mit Ersatz für Sitzung, App und webContents
  type Anfrage = (d: { url: string }, weiter: (x: { cancel: boolean }) => void) => void;
  type RechtAnfrage = (wc: unknown, recht: string, antwort: (x: boolean) => void, d: unknown) => void;
  type RechtPruefung = (wc: unknown, recht: string, quelle: string, d: unknown) => boolean;
  type Fenster = (d: { url: string }) => unknown;
  type Navigation = { isMainFrame: boolean; url: string; frame: unknown; preventDefault(): void };
  let anfrage: Anfrage = () => assert.fail("onBeforeRequest fehlt");
  let rechtAnfrage: RechtAnfrage = () => assert.fail("Rechte-Anfrage fehlt");
  let rechtPruefung: RechtPruefung = () => assert.fail("Rechte-Prüfung fehlt");
  let geraet: () => boolean = () => assert.fail("Geräte-Wache fehlt");
  let fenster: Fenster = () => assert.fail("Fenster-Wache fehlt");
  let webrtc = "";
  const navigation: ((e: Navigation) => void)[] = [];
  const downloads: ((e: { preventDefault(): void }) => void)[] = [];
  const sitzung = {
    webRequest: { onBeforeRequest: (f: Anfrage) => void (anfrage = f) },
    setPermissionRequestHandler: (f: RechtAnfrage) => void (rechtAnfrage = f),
    setPermissionCheckHandler: (f: RechtPruefung) => void (rechtPruefung = f),
    setDevicePermissionHandler: (f: () => boolean) => void (geraet = f),
    on: (e: string, f: (e: { preventDefault(): void }) => void) => void (e === "will-download" && downloads.push(f)),
  };
  const wc = {
    setWindowOpenHandler: (f: Fenster) => void (fenster = f),
    on: (e: string, f: (e: Navigation) => void) => void (e === "will-frame-navigate" && navigation.push(f)),
    setWebRTCIPHandlingPolicy: (p: string) => void (webrtc = p),
  };
  let erzeugt = 0;
  const app = { on: (e: string, f: (_e: unknown, w: typeof wc) => void) => void (e === "web-contents-created" && (erzeugt++, f({}, wc))) };
  zelleCjs.wachenAufstellen({ app, session: { defaultSession: sitzung } });
  assert.equal(erzeugt, 1, "web-contents-created");
  const rahmen = (e: Omit<Navigation, "preventDefault">) => {
    let nein = false;
    for (const f of navigation) f({ ...e, preventDefault: () => (nein = true) });
    return !nein;
  };
  const HAUPT = { parent: null };
  assert.equal(rahmen({ isMainFrame: false, url: SEITE, frame: { parent: HAUPT, url: "" } }), true, "frische Zelle direkt unter der App");
  assert.equal(rahmen({ isMainFrame: false, url: SEITE, frame: { parent: { parent: HAUPT }, url: "" } }), false, "Zelle in der Zelle");
  assert.equal(rahmen({ isMainFrame: false, url: SEITE, frame: { parent: HAUPT, url: SEITE } }), false, "lädt sich neu");
  assert.equal(rahmen({ isMainFrame: false, url: SEITE, frame: { parent: HAUPT, url: "app://zelle-vase/zelle.html" } }), false, "wandert hinein");
  assert.equal(rahmen({ isMainFrame: false, url: SEITE, frame: null }), false, "ohne Rahmen keine Zelle");
  const laedt = (url: string) => {
    let r = { cancel: true };
    anfrage({ url }, (x) => (r = x));
    return !r.cancel;
  };
  assert.equal(laedt(SEITE), true);
  for (const url of ["https://example.com/", "http://127.0.0.1:9/", "file:///etc/passwd"]) assert.equal(laedt(url), false, url);
  let antwort: boolean | null = null;
  rechtAnfrage({}, "clipboard-sanitized-write", (x) => (antwort = x), { requestingUrl: SEITE, isMainFrame: false });
  assert.equal(antwort, false);
  assert.equal(rechtPruefung(null, "fullscreen", "null", { requestingUrl: SEITE, isMainFrame: false }), false);
  assert.equal(geraet(), false);
  let verhindert = 0;
  for (const f of downloads) f({ preventDefault: () => verhindert++ });
  assert.equal(verhindert, 1, "Downloads verhindert");
  assert.deepEqual(fenster({ url: "https://example.com/" }), { action: "deny" });
  assert.equal(webrtc, "disable_non_proxied_udp");
});

await test("Erkennung: nur „mitgeliefert: true“ führt in den gemeinsamen Host – keine Id und kein anderer Wert; Wirt und Hauptprozess nennen denselben Host", () => {
  assert.equal(zelleCjs.GEMEINSAMER_HOST, G);
  assert.equal(wirt.GEMEINSAMER_HOST, zelleCjs.GEMEINSAMER_HOST);
  // Keine gültige Id ergibt ihn – weder nach der Host-Regel (zelle.cjs, auch die des Wirts) noch nach der des Regals
  const rest = G.slice("zelle-".length);
  assert.equal(zelleCjs.PLUGIN_ID.test(rest), false);
  assert.equal(regalCjs.idGut(rest), false);
  assert.equal(regalCjs.idGut("mitgeliefert"), true, "„mitgeliefert“ ist eine gewöhnliche Id …");
  assert.equal(wirt.zellenHost({ id: "mitgeliefert" }), "zelle-mitgeliefert", "… und bleibt für sich");
  for (const id of ["mitgeliefert", "zelle-mitgeliefert", "gridfinity", "vase", "a--b"]) {
    assert.notEqual(wirt.zellenHost({ id }), G, id);
    assert.notEqual(wirt.zellenHost({ id, mitgeliefert: false }), G, id);
  }
  assert.equal(wirt.zellenHost({ id: "gridfinity", mitgeliefert: true }), G);
  assert.equal(wirt.zellenHost({ id: "gridfinity" }), "zelle-gridfinity", "dieselbe Id als selbst geholtes: eigener Host");
  for (const wert of ["true", 1, {}, [], "ja"]) assert.equal(wirt.zellenHost({ id: "probe", mitgeliefert: wert as unknown as boolean }), "zelle-probe", JSON.stringify(wert));
  // Eine ungültige Id scheitert, bevor sie einen Host ergibt – auch an zelleStarten vorbei, direkt an der Zelle
  for (const id of [rest, "-", "Zelle", "a/b", "", 5]) {
    assert.throws(() => wirt.zellenHost({ id: id as string }), /Kennung eines Plugins/, String(id));
    assert.throws(() => wirt.zellenHost({ id: id as string, mitgeliefert: true }), /Kennung eines Plugins/, String(id));
  }
  assert.throws(() => new wirt.Zelle({ id: rest, name: "Trick", code: "" }), /Kennung eines Plugins/);
});

// ── 2. Der Wirt (src/plugins/wirt.ts) mit einer Chromium-Attrappe ──

const lz = readFileSync(join(ZELLE_ORDNER, "laufzeit.js"), "utf8");
const zellenLaufzeit = new Function(`${lz}\nreturn zellenLaufzeit;`)() as (p: { port: MessagePort; laden: () => Promise<unknown>; quelle?: string }) => Promise<void>;

interface Prozess {
  readonly nr: number;
  readonly host: string;
  lebt: boolean;
  readonly rahmen: Set<Rahmen>;
}
const prozesse = new Map<string, Prozess>(); // Host → zuletzt gestarteter Prozess
let prozessNr = 0;
const alleRahmen: Rahmen[] = [];
let lfd = 0;

// Ein iframe samt Zellen-Seite (wie electron/zelle/zelle.js): genau ein „start“ je Rahmen, danach über den Steuer-Port
// ping → pong, laden → Worker (hier: die echte Laufzeit am Port, im selben Prozess), ende → Worker weg
class Rahmen {
  name = "";
  hidden = false;
  style: Record<string, string> = {};
  src = "";
  contentWindow: { postMessage(m: unknown, ziel: string, ports: MessagePort[]): void } | null = null;
  readonly attribute = new Map<string, string>();
  readonly erhalten: { art: string; code?: string }[] = []; // was die Seite über ihren Steuer-Port bekam (ohne ping)
  prozess: Prozess | null = null;
  steuer: MessagePort | null = null;
  starts = 0;
  enden = 0; // beendete Worker
  weg = false;
  tot = false;
  private worker: MessagePort | null = null;
  private readonly hoerer: (() => void)[] = [];

  constructor() {
    alleRahmen.push(this);
  }
  setAttribute(k: string, v: string): void {
    this.attribute.set(k, v);
  }
  addEventListener(art: string, f: () => void): void {
    if (art === "load") this.hoerer.push(f);
  }
  // Wie Chromium: der Rahmen lädt im Prozess seines Hosts – im lebenden, sonst in einem neuen
  einhaengen(): void {
    setTimeout(() => {
      if (this.weg) return;
      const host = new URL(this.src).host;
      let p = prozesse.get(host);
      if (!p?.lebt) {
        p = { nr: ++prozessNr, host, lebt: true, rahmen: new Set() };
        prozesse.set(host, p);
      }
      p.rahmen.add(this);
      this.prozess = p;
      this.contentWindow = { postMessage: (m, _ziel, ports) => this.start(m, ports) };
      for (const f of this.hoerer) f();
    }, 2);
  }
  // Ein entfernter Rahmen nimmt sein Dokument samt Worker mit
  remove(): void {
    this.weg = true;
    this.sterben();
    this.prozess?.rahmen.delete(this);
  }
  // Dokument und Worker sind weg: keine Antwort mehr, nichts kommt mehr an
  sterben(): void {
    this.tot = true;
    this.workerWeg(false);
    if (this.steuer) {
      this.steuer.onmessage = null;
      this.steuer.close();
    }
  }
  private workerWeg(zaehlen: boolean): void {
    if (!this.worker) return;
    this.worker.close();
    this.worker = null;
    if (zaehlen) this.enden++;
  }
  private start(m: unknown, ports: readonly MessagePort[]): void {
    const n = m as { art?: unknown; api?: unknown } | null;
    if (this.tot || this.starts > 0 || n?.art !== "start" || n.api !== 1 || !ports?.[0]) return;
    this.starts++;
    const steuer = ports[0];
    this.steuer = steuer;
    steuer.onmessage = (ev: MessageEvent) => {
      const x = ev.data as { art?: unknown; nr?: unknown; code?: unknown } | null;
      if (this.tot || !x) return;
      if (x.art === "ping") return steuer.postMessage({ art: "pong", nr: x.nr });
      this.erhalten.push({ art: String(x.art), ...(typeof x.code === "string" && { code: x.code }) });
      if (x.art === "laden" && typeof x.code === "string" && ev.ports[0]) {
        this.workerWeg(true);
        const port = ev.ports[0];
        this.worker = port;
        const url = `data:text/javascript;base64,${Buffer.from(`${x.code}\n// ${++lfd}`).toString("base64")}`;
        void zellenLaufzeit({ port, laden: () => import(url), quelle: url });
      } else if (x.art === "ende") this.workerWeg(true);
    };
    steuer.postMessage({ art: "da" });
  }
}
(globalThis as Record<string, unknown>).document = {
  createElement: (tag: string) => {
    assert.equal(tag, "iframe");
    return new Rahmen();
  },
  body: { append: (r: Rahmen) => r.einhaengen() },
};

// Der eine lebende Rahmen eines Plugins
function rahmenVon(id: string): Rahmen {
  const da = alleRahmen.filter((r) => r.name === `zelle-${id}` && !r.weg);
  assert.equal(da.length, 1, `genau ein Rahmen für ${id}`);
  return da[0];
}
function prozessToeten(host: string): Prozess {
  const p = prozesse.get(host);
  assert.ok(p?.lebt, `kein lebender Prozess für ${host}`);
  p.lebt = false;
  for (const r of p.rahmen) r.sterben();
  return p;
}

// Jedes Probe-Plugin sagt im Plan, wer es ist; { haengt: true } antwortet nie
const PLUGIN = (wer: string) => `export default function (fw) {
  fw.erzeuger({
    art: "klotz", version: 1, name: "Klotz", parameter: { b: fw.mm(10) },
    async plan(p) {
      if (p.haengt) await new Promise(() => {});
      return { plan: { b: p.b, wer: ${JSON.stringify(wer)} } };
    },
    bauen() { throw new Error("hier nicht gebraucht"); },
  });
}`;
const O = { fristen: { plan: 300 }, start: { seite: 2000, da: 1000, bereit: 3000, ping: 150 } };
const probe = (id: string, mitgeliefert: boolean, o = O): Promise<Zelle> => wirt.zelleStarten({ id, name: id, code: PLUGIN(id), ...(mitgeliefert && { mitgeliefert: true }) }, o);
const wer = async (z: Zelle, p: Record<string, unknown> = { b: 1 }) => ((await z.plan("klotz", p)).plan as { wer: string }).wer;
const lebend = { verbunden: true, beendet: false };

await test("Wirt: mitgelieferte laden auf dem gemeinsamen Host – jedes in seinem eigenen iframe, alle in einem Prozess; selbst geholte je auf ihrem eigenen, auch mit der Id „mitgeliefert“ oder einem falschen Merkmal", async () => {
  const plugins: ZellenPlugin[] = [
    { id: "alpha", name: "Alpha", code: PLUGIN("alpha"), mitgeliefert: true },
    { id: "beta", name: "Beta", code: PLUGIN("beta"), mitgeliefert: true },
    { id: "mitgeliefert", name: "Fremd", code: PLUGIN("fremd") },
    { id: "gamma", name: "Gamma", code: PLUGIN("gamma"), mitgeliefert: "true" as unknown as boolean },
  ];
  const zellen: Zelle[] = [];
  for (const p of plugins) zellen.push(await wirt.zelleStarten(p, O));
  const rahmen = plugins.map((p) => rahmenVon(p.id));
  assert.deepEqual(rahmen.map((r) => r.src), [SEITE, SEITE, "app://zelle-mitgeliefert/zelle.html", "app://zelle-gamma/zelle.html"]);
  assert.deepEqual(zellen.map((z) => z.host), [G, G, "zelle-mitgeliefert", "zelle-gamma"]);
  // Je Plugin ein eigener iframe ohne allow-same-origin (in Chromium: eigenes Dokument, eigene undurchsichtige Herkunft),
  // eigener Steuer-Port, eigener Code – nur einmal geladen, nie der eines anderen
  assert.equal(new Set(rahmen).size, 4);
  assert.equal(new Set(rahmen.map((r) => r.steuer)).size, 4);
  for (const [i, r] of rahmen.entries()) {
    assert.equal(r.attribute.get("sandbox"), "allow-scripts", r.name);
    assert.equal(r.starts, 1, r.name);
    assert.deepEqual(r.erhalten, [{ art: "laden", code: plugins[i].code }], r.name);
  }
  // Ein Prozess für die beiden mitgelieferten, je einer für die anderen
  assert.equal(rahmen[0].prozess, rahmen[1].prozess);
  assert.equal(new Set(rahmen.map((r) => r.prozess)).size, 3);
  // Jede Antwort kommt aus dem eigenen Plugin
  assert.deepEqual(await Promise.all(zellen.map((z) => wer(z))), ["alpha", "beta", "fremd", "gamma"]);

  // Ein selbst geholtes mit der Id eines mitgelieferten ersetzt es auf seinem eigenen Host; der andere mitgelieferte bleibt
  const ersatz = await wirt.zelleStarten({ id: "alpha", name: "Alpha (selbst)", code: PLUGIN("alpha-selbst") }, O);
  assert.equal(rahmenVon("alpha").src, "app://zelle-alpha/zelle.html");
  assert.notEqual(rahmenVon("alpha").prozess, rahmen[1].prozess);
  assert.equal(rahmen[0].weg, true);
  assert.equal(rahmenVon("beta"), rahmen[1]);
  assert.equal(await wer(ersatz), "alpha-selbst");
  assert.equal(await wer(zellen[1]), "beta");
  assert.deepEqual(zellen[1].zustand, { ...lebend, rahmen: 1, starts: 1 });
  for (const p of plugins) wirt.zelleBeenden(p.id);
});

await test("Wirt: ein hängendes mitgeliefertes Plugin, sein Neustart und der Tod seiner Seite lassen die anderen im gemeinsamen Host in Ruhe", async () => {
  const a = await probe("haengt-a", true);
  const b = await probe("haengt-b", true);
  const ra = rahmenVon("haengt-a");
  const rb = rahmenVon("haengt-b");
  assert.deepEqual([ra.src, rb.src], [SEITE, SEITE]);
  assert.equal(ra.prozess, rb.prozess, "beide im gemeinsamen Prozess");
  // A hängt: sein Ruf läuft in die Frist – B antwortet währenddessen
  const haengt = scheitert(a.plan("klotz", { b: 1, haengt: true }));
  assert.equal(await wer(b, { b: 2 }), "haengt-b");
  const f = await haengt;
  assert.equal(f.code, "gestoert");
  assert.match(f.message, /antwortet nicht/);
  await bis(() => ra.enden === 1, "der Worker von A ist beendet");
  assert.deepEqual([ra.enden, rb.enden], [1, 0], "nur der Worker von A ist beendet");
  // A startet beim nächsten Ruf neu, im selben iframe; B merkt nichts
  assert.equal(await wer(a, { b: 3 }), "haengt-a");
  assert.deepEqual(a.zustand, { ...lebend, rahmen: 1, starts: 2 });
  assert.deepEqual(b.zustand, { ...lebend, rahmen: 1, starts: 1 });
  // Die Seite von A stirbt allein: der Ruf dorthin läuft in die Frist, der nächste bekommt einen frischen iframe –
  // wieder auf dem gemeinsamen Host, im selben Prozess; der Rahmen von B bleibt, wie er ist
  ra.sterben();
  assert.equal((await scheitert(a.plan("klotz", { b: 4 }))).code, "gestoert");
  assert.equal(await wer(a, { b: 5 }), "haengt-a");
  const ra2 = rahmenVon("haengt-a");
  assert.notEqual(ra2, ra);
  assert.equal(ra.weg, true);
  assert.equal(ra2.src, SEITE);
  assert.equal(ra2.prozess, rb.prozess);
  assert.deepEqual(a.zustand, { ...lebend, rahmen: 2, starts: 3 });
  assert.equal(rahmenVon("haengt-b"), rb);
  assert.deepEqual([rb.weg, rb.enden, rb.erhalten.length], [false, 0, 1]);
  assert.deepEqual(b.zustand, { ...lebend, rahmen: 1, starts: 1 });
  assert.equal(await wer(b, { b: 6 }), "haengt-b");
  wirt.zelleBeenden("haengt-a");
  wirt.zelleBeenden("haengt-b");
});

await test("Wirt: die Startgrenze zählt je Plugin – eines ist gestört, das andere im selben Host läuft weiter", async () => {
  const o = { ...O, start: { ...O.start, starts: 3 } };
  const a = await probe("grenze-a", true, o);
  const b = await probe("grenze-b", true, o);
  assert.deepEqual([rahmenVon("grenze-a").src, rahmenVon("grenze-b").src], [SEITE, SEITE]);
  // Start und zwei Neustarts von A enden je in der Frist – danach ist A gestört
  for (let i = 0; i < 3; i++) assert.equal((await scheitert(a.plan("klotz", { b: 1, haengt: true }))).code, "gestoert", `Hänger ${i + 1}`);
  const f = await scheitert(a.plan("klotz", { b: 1 }));
  assert.equal(f.code, "gestoert");
  assert.match(f.message, /zu oft neu gestartet/);
  assert.equal(a.zustand.starts, 3);
  // B hat sein eigenes Budget und davon erst einen Start gebraucht
  assert.equal(await wer(b), "grenze-b");
  assert.deepEqual(b.zustand, { ...lebend, rahmen: 1, starts: 1 });
  assert.equal(rahmenVon("grenze-b").enden, 0);
  wirt.zelleBeenden("grenze-a");
  wirt.zelleBeenden("grenze-b");
});

await test("Wirt: stirbt der gemeinsame Prozess, startet jedes mitgelieferte sauber neu – frischer iframe, neuer gemeinsamer Prozess, eigenes Startbudget; selbst geholte merken nichts", async () => {
  const a = await probe("tod-a", true);
  const b = await probe("tod-b", true);
  const u = await probe("tod-u", false);
  const vorher = rahmenVon("tod-a").prozess!;
  assert.equal(vorher.host, G);
  assert.equal(rahmenVon("tod-b").prozess, vorher);
  assert.notEqual(rahmenVon("tod-u").prozess, vorher);
  prozessToeten(G);
  // Das selbst geholte läuft in seinem eigenen Prozess weiter, ohne Neustart
  assert.equal(await wer(u), "tod-u");
  assert.deepEqual(u.zustand, { ...lebend, rahmen: 1, starts: 1 });
  // Jedes mitgelieferte für sich: der erste Ruf danach läuft in seine Frist, der nächste findet die Seite nicht mehr
  // und startet in einem frischen iframe auf dem gemeinsamen Host
  for (const [z, id] of [[a, "tod-a"], [b, "tod-b"]] as const) {
    const alt = rahmenVon(id);
    assert.equal((await scheitert(z.plan("klotz", { b: 1 }))).code, "gestoert", id);
    assert.equal(await wer(z, { b: 2 }), id);
    const neu = rahmenVon(id);
    assert.notEqual(neu, alt, id);
    assert.equal(alt.weg, true, id);
    assert.equal(neu.src, SEITE, id);
    assert.deepEqual(z.zustand, { ...lebend, rahmen: 2, starts: 2 }, id);
  }
  // Die frischen Rahmen teilen sich wieder einen Prozess – einen neuen
  const danach = rahmenVon("tod-a").prozess!;
  assert.equal(rahmenVon("tod-b").prozess, danach);
  assert.notEqual(danach, vorher);
  assert.equal(danach.lebt, true);
  assert.deepEqual([...danach.rahmen].map((r) => r.name).sort(), ["zelle-tod-a", "zelle-tod-b"]);
  assert.equal(rahmenVon("tod-u").prozess!.lebt, true);
  for (const id of ["tod-a", "tod-b", "tod-u"]) wirt.zelleBeenden(id);
});

await test("Wirt: in die Zelle eines mitgelieferten kommt kein fremder Code – codeTauschen scheitert, ohne etwas zu ändern; selbst geholte tauschen wie bisher", async () => {
  const a = await probe("tausch-a", true);
  const f = await scheitert(a.codeTauschen(PLUGIN("eindringling")));
  assert.match(f.message, /mitgeliefert/);
  assert.equal(await wer(a), "tausch-a");
  assert.deepEqual(a.zustand, { ...lebend, rahmen: 1, starts: 1 });
  assert.deepEqual(rahmenVon("tausch-a").erhalten, [{ art: "laden", code: PLUGIN("tausch-a") }], "kein zweites laden");
  // Auch wenn jemand das Merkmal danach umstellt: der Host steht mit der Zelle fest, der Tausch bleibt verboten
  a.plugin.mitgeliefert = false;
  assert.equal(a.host, G);
  assert.match((await scheitert(a.codeTauschen(PLUGIN("eindringling")))).message, /mitgeliefert/);
  assert.equal(await wer(a), "tausch-a");
  // Selbst geholt: die Autorenschleife tauscht den Code in derselben Zelle
  const u = await probe("tausch-u", false);
  await u.codeTauschen(PLUGIN("tausch-u-neu"));
  assert.equal(await wer(u), "tausch-u-neu");
  assert.equal(rahmenVon("tausch-u").src, "app://zelle-tausch-u/zelle.html");
  wirt.zelleBeenden("tausch-a");
  wirt.zelleBeenden("tausch-u");
});

if (NUR && n === 0) assert.fail(`kein Test passt zu „${NUR}“`);
console.log(`zelle-gemeinsam-test: ${n}/${n} grün`);
process.exit(0);
