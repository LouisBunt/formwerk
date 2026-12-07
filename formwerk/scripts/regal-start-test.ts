// Erstwahl während des Plugin-Starts (Prüfung): der Start (regal.ts startenAusRegal) lädt die mitgelieferten Plugins
// nacheinander; wird die Erstwahl übernommen, während er noch läuft, darf ein abgewähltes Plugin danach nicht laden –
// auch eines, das die Ladekette noch gar nicht erreicht hat, und auch, wenn die Liste des Starts älter ist als die Wahl.
// Dazu: mitgelieferte laufen auf dem gemeinsamen Host; schaltet die Erstwahl ein abgeschaltetes
// ein und liefert pluginLesen dafür ein gleichnamiges eigenes Plugin (quelle „nutzer“, etwa weil der Paketordner gerade
// nicht lesbar ist), läuft es auf seinem eigenen Host – nie im gemeinsamen Prozess der mitgelieferten.
// Echt: regal.ts, wirt.ts, leitung.ts, bruecke.ts, electron/zelle/laufzeit.js und der Code von plugins/gridfinity und
// plugins/vase. Attrappe: die Desktop-Brücke (IPC mit Verzug, plugins.json im Speicher) und der iframe der Zelle (lädt
// nach LADE ms und spielt zelle.js: start → da, laden → Laufzeit, ping → pong). Jeder Fall läuft in einem eigenen
// Prozess (der Start läuft einmal je Sitzung).
// node scripts/regal-start-test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIESE = fileURLToPath(import.meta.url);
const WURZEL = join(dirname(DIESE), "..");

interface Fall {
  readonly name: string;
  readonly an: readonly string[]; // in der Erstwahl angehakt
  readonly reaktion: number; // ms nach dem Erscheinen der Liste bis „Übernehmen“
  readonly listeAlt?: boolean; // die Liste des Starts kommt erst nach der Wahl an, mit dem Stand von vorher
  readonly ausAnfangs?: readonly string[]; // vor dem Start abgeschaltet (plugins.json)
  readonly quelleVon?: Readonly<Record<string, string>>; // was pluginLesen als Quelle meldet (sonst „mitgeliefert“)
  readonly still?: "ohne" | "mit"; // Willkommensschritt: erstwahlStill ohne Fenster, ohne bzw. mit Meldung
  readonly gesehenAnfangs?: readonly string[]; // schon zur Wahl gestanden (plugins.json „gesehen“)
}
interface Ergebnis {
  readonly laeuft: Record<string, boolean>;
  readonly hosts: Record<string, string | null>;
  readonly aus: readonly string[];
  readonly meldung: string | null;
  readonly setzen?: readonly { angeboten: string[]; an: string[] }[]; // Aufrufe von pluginErstwahlSetzen
  readonly fensterGezeigt?: boolean; // erstwahl.value war irgendwann gesetzt
}

if (!process.env.FW_REGAL_FALL) {
  const FAELLE: readonly Fall[] = [
    { name: "Vase (später in der Kette) abgewählt, während Gridfinity lädt", an: ["gridfinity"], reaktion: 150 },
    { name: "Vase abgewählt, sofort übernommen", an: ["gridfinity"], reaktion: 0 },
    { name: "Vase abgewählt, erst nach dem Start übernommen", an: ["gridfinity"], reaktion: 1500 },
    { name: "Gridfinity (gerade in der Kette) abgewählt", an: ["vase"], reaktion: 150 },
    { name: "beide abgewählt", an: [], reaktion: 150 },
    { name: "die Liste des Starts kommt erst nach der Wahl an", an: ["gridfinity"], reaktion: 0, listeAlt: true },
    {
      name: "Erstwahl schaltet ein abgeschaltetes ein, pluginLesen liefert ein gleichnamiges eigenes – eigener Host",
      an: ["gridfinity", "vase"],
      reaktion: 1500,
      ausAnfangs: ["vase"],
      quelleVon: { vase: "nutzer" },
    },
  ];
  let n = 0;
  for (const f of FAELLE) {
    const t0 = performance.now();
    const p = spawnSync(process.execPath, [DIESE], { env: { ...process.env, FW_REGAL_FALL: JSON.stringify(f) }, encoding: "utf8", timeout: 120_000 });
    const zeile = p.stdout.trim().split("\n").pop() ?? "";
    try {
      assert.equal(p.status, 0, `Prozess endete mit ${p.status}:\n${p.stderr}`);
      const e = JSON.parse(zeile) as Ergebnis;
      const soll = Object.fromEntries(["gridfinity", "vase"].map((id) => [id, f.an.includes(id)]));
      assert.deepEqual(e.laeuft, soll, `läuft: ${JSON.stringify(e.laeuft)} statt ${JSON.stringify(soll)}`);
      // Mitgelieferte im gemeinsamen Host, ein eigenes Plugin gleichen Namens auf seinem eigenen
      const hostSoll = Object.fromEntries(
        ["gridfinity", "vase"].map((id) => [id, !f.an.includes(id) ? null : f.quelleVon?.[id] === "nutzer" ? `zelle-${id}` : "zelle--mitgeliefert"]),
      );
      assert.deepEqual(e.hosts, hostSoll, `Hosts: ${JSON.stringify(e.hosts)} statt ${JSON.stringify(hostSoll)}`);
      assert.deepEqual([...e.aus].sort(), ["gridfinity", "vase"].filter((id) => !f.an.includes(id)), "plugins.json");
      assert.ok(e.meldung?.includes("änderbar unter Einstellungen → Plugins"), `Meldung: ${e.meldung}`);
    } catch (err) {
      console.error(`✗ ${f.name}\n${p.stdout}`);
      throw err;
    }
    console.log(`✓ ${f.name} (${(performance.now() - t0).toFixed(0)} ms)`);
    n++;
  }
  // Willkommensschritt: die Plugins still übernehmen (ohne Häkchenliste), mit ihrer Vorgabe; die Meldung nur auf Wunsch
  const STILL: readonly (Fall & { pruefen: (e: Ergebnis) => void })[] = [
    {
      name: "erstwahlStill: alle angebotenen mit ihrer Vorgabe übernommen, ohne Fenster, ohne Meldung",
      an: [], reaktion: 0, still: "ohne", ausAnfangs: ["vase"],
      pruefen: (e) => {
        assert.deepEqual(e.setzen, [{ angeboten: ["gridfinity", "vase"], an: ["gridfinity"] }], "einmal mit allen angebotenen, an = die aktiven");
        assert.equal(e.fensterGezeigt, false, "die Häkchenliste erscheint nicht");
        assert.deepEqual(e.laeuft, { gridfinity: true, vase: false }, "geladen wie nach erstwahlUebernehmen");
        assert.deepEqual(e.aus, ["vase"]);
        assert.equal(e.meldung, null, "keine Meldung");
      },
    },
    {
      name: "erstwahlStill({ meldung: true }): dazu die Meldung „… an – änderbar unter Einstellungen → Plugins“",
      an: [], reaktion: 0, still: "mit",
      pruefen: (e) => {
        assert.deepEqual(e.setzen, [{ angeboten: ["gridfinity", "vase"], an: ["gridfinity", "vase"] }]);
        assert.equal(e.fensterGezeigt, false);
        assert.deepEqual(e.laeuft, { gridfinity: true, vase: true });
        assert.match(e.meldung ?? "", /^Gridfinity.*, Vase an – änderbar unter Einstellungen → Plugins$/);
      },
    },
    {
      name: "erstwahlStill: nichts angeboten (alles schon gesehen) → kein Aufruf, keine Meldung",
      an: [], reaktion: 0, still: "mit", gesehenAnfangs: ["gridfinity", "vase"],
      pruefen: (e) => {
        assert.deepEqual(e.setzen, []);
        assert.equal(e.fensterGezeigt, false);
        assert.equal(e.meldung, null);
      },
    },
  ];
  for (const f of STILL) {
    const t0 = performance.now();
    const { pruefen, ...fall } = f;
    const p = spawnSync(process.execPath, [DIESE], { env: { ...process.env, FW_REGAL_FALL: JSON.stringify(fall) }, encoding: "utf8", timeout: 120_000 });
    const zeile = p.stdout.trim().split("\n").pop() ?? "";
    try {
      assert.equal(p.status, 0, `Prozess endete mit ${p.status}:\n${p.stderr}`);
      pruefen(JSON.parse(zeile) as Ergebnis);
    } catch (err) {
      console.error(`✗ ${f.name}\n${p.stdout}`);
      throw err;
    }
    console.log(`✓ ${f.name} (${(performance.now() - t0).toFixed(0)} ms)`);
    n++;
  }
  console.log(`regal-start-test: ${n}/${n} grün`);
  process.exit(0);
}

// ── Ein Fall (Kindprozess) ──
const fall = JSON.parse(process.env.FW_REGAL_FALL) as Fall;
const LADE: Record<string, number> = { gridfinity: 400, vase: 400 };
const IPC = 3;
const warte = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ok = <T>(wert: T) => ({ ok: true as const, wert });

// Desktop-Brücke: plugins.json im Speicher – wie nach einem Update von 1.1.x (nichts gesehen, alles an)
const MITGELIEFERT = ["gridfinity", "vase"];
const manifest = (id: string) => JSON.parse(readFileSync(join(WURZEL, "plugins", id, "plugin.json"), "utf8")) as { name: string; version: string };
const datei = { aus: [...(fall.ausAnfangs ?? [])], gesehen: [...(fall.gesehenAnfangs ?? [])] };
const setzen: { angeboten: string[]; an: string[] }[] = [];
const ipc = <T>(f: () => T, ms = IPC) => new Promise<T>((r) => setTimeout(() => r(f()), ms));
const eintrag = (id: string) => ({ id, ...manifest(id), quelle: "mitgeliefert", aktiv: !datei.aus.includes(id), hash: "h" });
const leer = () => ipc(() => ok(null));
const bruecke = {
  // listeAlt: der Stand beim Fragen, die Antwort erst 300 ms später (nach der Wahl)
  pluginsListe: () => {
    if (!fall.listeAlt) return ipc(() => ok(MITGELIEFERT.map(eintrag)));
    const stand = MITGELIEFERT.map(eintrag);
    return ipc(() => ok(stand), 300);
  },
  pluginLesen: (id: string) =>
    ipc(() =>
      ok({
        plugin: { id, name: manifest(id).name, version: manifest(id).version, code: readFileSync(join(WURZEL, "plugins", id, "plugin.js"), "utf8") },
        hash: "h",
        quelle: fall.quelleVon?.[id] ?? "mitgeliefert",
      }),
    ),
  pluginsAus: () => ipc(() => ok([...datei.aus])),
  pluginsOrdner: () => ipc(() => ok("/nirgends")),
  pluginErstwahl: () => ipc(() => ok(MITGELIEFERT.filter((id) => !datei.gesehen.includes(id)).map(eintrag))),
  pluginErstwahlSetzen: (angeboten: string[], an: string[]) =>
    ipc(() => {
      setzen.push({ angeboten: [...angeboten], an: [...an] });
      datei.aus = [...new Set([...datei.aus.filter((id) => !angeboten.includes(id)), ...angeboten.filter((id) => !an.includes(id))])];
      datei.gesehen = [...new Set([...datei.gesehen, ...angeboten])];
      return ok({ aus: datei.aus, gesehen: datei.gesehen });
    }),
  beiPluginPaket: () => {},
  beiPluginGeaendert: () => {},
  pluginInstallieren: leer,
  pluginSchalten: leer,
  pluginEntfernen: leer,
  pluginOrdnerZeigen: leer,
  pluginPaketWaehlen: leer,
  pluginNeu: leer,
  pluginKopieren: leer,
  pluginTeilen: leer,
  pluginCodeZeigen: leer,
};
(globalThis as Record<string, unknown>).formwerkSprache = process.env.FORMWERK_SPRACHE ?? "de";
(globalThis as Record<string, unknown>).window = { formwerk: bruecke, addEventListener: () => {}, removeEventListener: () => {} };

// iframe der Zelle (wie electron/zelle/zelle.js), die Laufzeit der Zelle echt
const lz = readFileSync(join(WURZEL, "electron", "zelle", "laufzeit.js"), "utf8");
const zellenLaufzeit = new Function(`${lz}\nreturn zellenLaufzeit;`)() as (p: { port: MessagePort; laden: () => Promise<unknown>; quelle?: string }) => Promise<void>;
let lfd = 0;
class Rahmen {
  name = "";
  hidden = false;
  style: Record<string, string> = {};
  src = "";
  contentWindow: { postMessage: (m: unknown, ziel: string, ports: MessagePort[]) => void } | null = null;
  private weg = false;
  private hoerer: (() => void)[] = [];
  setAttribute() {}
  addEventListener(_t: string, f: () => void) {
    this.hoerer.push(f);
  }
  remove() {
    this.weg = true;
  }
  einhaengen() {
    const id = this.name.slice("zelle-".length);
    setTimeout(() => {
      if (this.weg) return;
      this.contentWindow = { postMessage: (m, _z, ports) => this.start(m as { art?: string }, ports) };
      for (const f of this.hoerer) f();
    }, LADE[id] ?? 300);
  }
  private start(m: { art?: string }, ports: MessagePort[]) {
    if (m?.art !== "start" || !ports?.[0]) return;
    const steuer = ports[0];
    steuer.onmessage = (ev: MessageEvent) => {
      const n = ev.data as { art?: string; nr?: number; code?: string };
      if (n.art === "ping") steuer.postMessage({ art: "pong", nr: n.nr });
      else if (n.art === "laden" && typeof n.code === "string" && ev.ports[0]) {
        const url = `data:text/javascript;base64,${Buffer.from(`${n.code}\n// ${++lfd}`).toString("base64")}`;
        void zellenLaufzeit({ port: ev.ports[0], laden: () => import(url), quelle: url });
      }
    };
    steuer.postMessage({ art: "da" });
  }
}
(globalThis as Record<string, unknown>).document = { createElement: () => new Rahmen(), body: { append: (r: Rahmen) => r.einhaengen() } };
console.warn = () => {};

const regal = await import("../src/plugins/regal.ts");
const wirt = await import("../src/plugins/wirt.ts");
const { meldung } = await import("../src/befehle/rahmen.ts");

// Willkommensschritt: Start im Hintergrund, dann die stille Übernahme statt der Häkchenliste
if (fall.still) {
  let fensterGezeigt = false;
  const ab = regal.erstwahl.subscribe((w) => void (w && (fensterGezeigt = true)));
  const start = regal.zellenPluginsStarten();
  await warte(16);
  await regal.erstwahlStill(fall.still === "mit" ? { meldung: true } : {});
  await start;
  await warte(300);
  ab();
  const e: Ergebnis = {
    laeuft: Object.fromEntries(MITGELIEFERT.map((id) => [id, !!wirt.zelleVon(id)])),
    hosts: Object.fromEntries(MITGELIEFERT.map((id) => [id, wirt.zelleVon(id)?.host ?? null])),
    aus: datei.aus,
    meldung: meldung.peek()?.text ?? null,
    setzen,
    fensterGezeigt,
  };
  console.log(JSON.stringify(e));
  process.exit(0);
}

// Wie app/start.tsx (Start im Hintergrund) und App2 (Erstwahl nach dem ersten Bild, ohne Einführung)
const start = regal.zellenPluginsStarten();
await warte(16);
void regal.erstwahlAnbieten();
while (!regal.erstwahl.peek()) await warte(1);
await warte(fall.reaktion);
await regal.erstwahlUebernehmen(new Set(fall.an));
await start;
await warte(300);
const ergebnis: Ergebnis = {
  laeuft: Object.fromEntries(MITGELIEFERT.map((id) => [id, !!wirt.zelleVon(id)])),
  hosts: Object.fromEntries(MITGELIEFERT.map((id) => [id, wirt.zelleVon(id)?.host ?? null])),
  aus: datei.aus,
  meldung: meldung.peek()?.text ?? null,
};
console.log(JSON.stringify(ergebnis));
process.exit(0);
