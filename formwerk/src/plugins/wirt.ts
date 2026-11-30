// Der Wirt (docs/plugins.md#bausteine): hält je Plugin eine Zelle am Leben – einen unsichtbaren iframe mit eigener
// Herkunft (sandbox ohne allow-same-origin: jedes Dokument hat seine eigene, undurchsichtige), darin die Zellen-Seite
// (electron/zelle/zelle.js) und deren Worker mit dem Plugin. Wo der iframe lädt (zellenHost):
//   - ein selbst geholtes Plugin auf seinem eigenen Host app://zelle-<id> – Chromium gibt ihm einen eigenen Prozess;
//   - die mitgelieferten gemeinsam auf app://zelle--mitgeliefert – ein Prozess für alle statt einem je Plugin. Jedes
//     behält seinen iframe, seinen Worker und seine Ports: keine gemeinsamen Objekte, kein Weg von einem zum anderen.
//     Mitgeliefert heißt: aus dem Paket gelesen (regal.ts, Quelle „mitgeliefert“ oder das Bündel) – nie wegen der Id;
//     keine Id ergibt den gemeinsamen Host.
// Der Wirt
//   - startet den iframe genau einmal (ein zweites `start` nimmt die Seite nicht an) und gibt ihr einen Steuer-Port,
//   - lässt das Plugin laden und spricht danach über die Leitung (leitung.ts) mit ihm,
//   - beendet den Worker nach einer Störung (hängt, flutet, bestätigt keinen Abbruch) und startet ihn beim nächsten
//     Ruf neu – höchstens ein paar Mal je Minute, gezählt je Plugin,
//   - ersetzt eine tote Zelle (Seite antwortet nicht auf ping) durch einen frischen iframe – nur ihren eigenen, die
//     anderen im gemeinsamen Host bleiben, wie sie sind. Stirbt der gemeinsame Prozess, sind alle mitgelieferten Seiten
//     tot: jede Zelle merkt es selbst (der erste Ruf danach läuft in seine Frist, der nächste findet die Seite nicht
//     mehr) und startet in einem frischen iframe, den Chromium mit den anderen wieder in einen Prozess legt.
// Der Kern-Port verlässt den Wirt nie: das Plugin bekommt Kern-Anfragen nur über den Vermittler eines Baus.

import { testmodus } from "../diagnose/testschnittstelle.ts";
import type { KernV2 } from "../kern2/protokoll.ts";
import { kernStarten } from "../kern2/start.ts";
import { type Abmelden, angemeldetePlugins } from "./anmeldung.ts";
import { konsoleFehler, konsoleSchreiben } from "./konsole.ts";
import { kurzText } from "./daten.ts";
import { zellenBefehlFuer, zellenPluginAnmelden } from "./bruecke.ts";
import { type Beschreibung, Leitung, type LeitungOptionen, MITGELIEFERT_RAHMEN, type PluginBau, PluginFehler, type PluginPlan, type RufOptionen } from "./leitung.ts";
import { tr } from "../sprache/sprache.ts";

export interface ZellenPlugin {
  /** Kennung des Plugins – wird zum Host der Zelle (app://zelle-<id>), außer bei mitgelieferten (zellenHost). */
  id: string;
  name: string;
  /** Version aus dem Manifest – steht an den gebauten Objekten. */
  version?: string;
  /** Der Quelltext des Plugins: ein ES-Modul mit `export default function (fw) { … }`. */
  code: string;
  /**
   * Aus plugins/ im Paket: läuft im gemeinsamen Host der mitgelieferten (zellenHost, nur `true` zählt), mit größeren
   * Grenzen (MITGELIEFERT_RAHMEN); die Arten ausgezogener Erzeuger behalten ihren Namen (bruecke.ts zellenArt).
   */
  mitgeliefert?: boolean;
}

export const START = {
  seite: 10_000, // bis die Zellen-Seite geladen ist
  da: 5_000, // bis sie sich meldet
  bereit: 10_000, // bis das Plugin seine Erzeuger angemeldet hat
  ping: 1_500,
  starts: 6, // Starts je Minute (der erste und fünf Neustarts)
};

export interface ZellenOptionen {
  kern?: KernV2;
  fristen?: LeitungOptionen["fristen"];
  grenzen?: LeitungOptionen["grenzen"];
  start?: Partial<typeof START>;
}

const ID = /^[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?$/;
const ID_TEXT = tr("Die Kennung eines Plugins besteht aus Kleinbuchstaben, Ziffern und Bindestrichen.");

/** Host der gemeinsamen Zelle der mitgelieferten Plugins (wie electron/zelle.cjs; scripts/zelle-gemeinsam-test.ts hält beide gleich). */
export const GEMEINSAMER_HOST = "zelle--mitgeliefert";

/**
 * Der Zellen-Host eines Plugins: mitgelieferte teilen sich GEMEINSAMER_HOST, jedes andere hat seinen eigenen. Eine Id
 * beginnt nie mit „-“ – `zelle-<id>` ist nie der gemeinsame Host, gleich wie das Plugin heißt. Eine ungültige Id
 * scheitert schon hier: auch eine Zelle, die jemand ohne zelleStarten baut, kommt so nicht an den gemeinsamen Host.
 */
export function zellenHost(plugin: Pick<ZellenPlugin, "id" | "mitgeliefert">): string {
  if (typeof plugin.id !== "string" || !ID.test(plugin.id)) throw new PluginFehler(ID_TEXT);
  return plugin.mitgeliefert === true ? GEMEINSAMER_HOST : `zelle-${plugin.id}`;
}

class Zeit extends Error {}
class Tot extends Error {}

const mitFrist = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise((ja, nein) => {
    const uhr = setTimeout(() => nein(new Zeit(tr("Zeitüberschreitung"))), ms);
    p.then(
      (w) => (clearTimeout(uhr), ja(w)),
      (e) => (clearTimeout(uhr), nein(e)),
    );
  });

export class Zelle {
  readonly plugin: ZellenPlugin;
  /** Wo der iframe lädt (zellenHost) – steht mit der Zelle fest, auch für jeden Neustart. */
  readonly host: string;
  private readonly o: ZellenOptionen;
  private readonly zeiten: typeof START;
  private rahmen: HTMLIFrameElement | null = null;
  private steuer: MessagePort | null = null;
  private leitung: Leitung | null = null;
  private start: Promise<Leitung> | null = null;
  private erzeuger: readonly Beschreibung[] | null = null;
  private abdruck = "";
  private starts: number[] = [];
  private rahmenNr = 0;
  private pingNr = 0;
  private readonly pongs = new Map<number, () => void>();
  private da: (() => void) | null = null;
  private beiWorkerFehler: ((text: string) => void) | null = null;
  private zu = false;
  private code: string; // der Code, mit dem der nächste Worker startet (codeTauschen)
  private stand = 0; // zählt Code-Tausche: der Teil-Cache eines laufenden Befehls nimmt danach keine alten Körper mehr

  constructor(plugin: ZellenPlugin, o: ZellenOptionen = {}) {
    this.plugin = plugin;
    this.host = zellenHost(plugin);
    this.code = plugin.code;
    this.o = o;
    this.zeiten = { ...START, ...o.start };
  }

  /** Wie oft der Code getauscht wurde (bruecke.ts: Präfix der Cache-Schlüssel). */
  get codeStand(): number {
    return this.stand;
  }
  /** Für Tests und Diagnose. */
  get zustand(): { verbunden: boolean; rahmen: number; starts: number; beendet: boolean } {
    return { verbunden: this.leitung !== null && !this.leitung.geschlossen, rahmen: this.rahmenNr, starts: this.starts.length, beendet: this.zu };
  }

  /** Die Erzeuger des Plugins (startet die Zelle, wenn sie nicht läuft). */
  async beschreibungen(): Promise<readonly Beschreibung[]> {
    await this.verbunden();
    return this.erzeuger!;
  }
  // Fehler beim Start stehen schon als „Start“ in der Konsole (laden) – hier nur die des Rufs selbst
  async plan(art: string, p: unknown, o?: Pick<RufOptionen, "signal" | "frist">): Promise<PluginPlan> {
    const leitung = await this.verbunden();
    try {
      return await leitung.plan(art, p, o);
    } catch (e) {
      konsoleFehler(this.plugin.id, "plan", e);
      throw e;
    }
  }
  /** Nur der Dialog zu Werten (fragen(p) des Plugins), ohne Plan. */
  async fragen(art: string, p: unknown): Promise<unknown> {
    const leitung = await this.verbunden();
    try {
      return await leitung.fragen(art, p);
    } catch (e) {
      konsoleFehler(this.plugin.id, "plan", e);
      throw e;
    }
  }
  /** Werte angleichen (normalisieren(p) des Plugins), bevor der Rahmen plant. */
  async normalisieren(art: string, p: unknown): Promise<unknown> {
    const leitung = await this.verbunden();
    try {
      return await leitung.normalisieren(art, p);
    } catch (e) {
      konsoleFehler(this.plugin.id, "plan", e);
      throw e;
    }
  }
  async kurz(art: string, p: unknown): Promise<string | null> {
    return (await this.verbunden()).kurz(art, p);
  }
  async migrieren(art: string, alt: unknown, von: number): Promise<unknown> {
    return (await this.verbunden()).migrieren(art, alt, von);
  }
  async bauen(
    art: string,
    plan: unknown,
    o: { kern?: KernV2; stufe?: "umriss" | "voll" } & Pick<RufOptionen, "signal" | "frist" | "belegen" | "fortschritt" | "cache"> = {},
  ): Promise<PluginBau> {
    const kern = o.kern ?? this.o.kern ?? (await kernStarten());
    const leitung = await this.verbunden();
    try {
      return await leitung.bauen(art, plan, { ...o, kern });
    } catch (e) {
      konsoleFehler(this.plugin.id, "bauen", e);
      throw e;
    }
  }

  /**
   * Autorenschleife: neuer Code, dieselbe Zelle. Der Worker startet gleich mit dem neuen Code (eigenes
   * Neustart-Budget); meldet er dieselben Erzeuger an (gleicher Abdruck), bleibt die Anmeldung samt laufender Befehle –
   * sonst scheitert der Neustart („andere Erzeuger“) und das Plugin muss ganz neu geladen werden. Laufende Rufe enden
   * als gestört (die Vorschau rechnet danach neu). Liefert die Beschreibungen nach dem Neustart. Nur für selbst geholte
   * Plugins – bei einem mitgelieferten scheitert der Tausch, ohne dass sich etwas ändert.
   */
  async codeTauschen(code: string): Promise<readonly Beschreibung[]> {
    if (this.zu) throw new PluginFehler(tr`„${this.plugin.name}“ wurde beendet.`, { code: "gestoert" });
    // Mitgelieferte laufen im gemeinsamen Host und mit den Rechten des Pakets: fremder Code kommt dort nie hinein. Die
    // Autorenschleife gilt nur für Plugins im Plugin-Ordner – ein gleichnamiges lädt regal.ts als eigenes Plugin neu.
    if (this.host === GEMEINSAMER_HOST || this.plugin.mitgeliefert === true) throw new PluginFehler(tr`„${this.plugin.name}“ ist mitgeliefert – sein Code lässt sich nicht austauschen.`);
    // Ein Start mit dem bisherigen Code läuft noch (zweites Speichern kurz hintereinander): erst abwarten – sonst endete
    // sein Worker hier, und der Start, auf den dieser Tausch gleich wartet, käme nie an
    if (this.start) await this.start.catch(() => {});
    if (this.zu) throw new PluginFehler(tr`„${this.plugin.name}“ wurde beendet.`, { code: "gestoert" });
    const vorher = { code: this.code, starts: this.starts };
    this.code = code;
    this.stand++;
    this.starts = [];
    const alt = this.leitung;
    this.leitung = null;
    alt?.schliessen(tr`„${this.plugin.name}“ wird neu geladen.`, "abgebrochen");
    this.workerEnde();
    try {
      return await this.beschreibungen();
    } catch (e) {
      // „anders“ oder der neue Code startet nicht: bis zum vollen Neuladen läuft die Zelle mit dem bisherigen Code weiter
      // (sonst scheiterte jede Eingabe des laufenden Befehls am neuen Code) – außer ein neuerer Tausch kam dazwischen
      if (this.code === code) {
        this.code = vorher.code;
        this.starts = vorher.starts;
      }
      throw e;
    }
  }

  /** Zelle samt iframe entfernen. Laufende Rufe scheitern, ihre Körper werden freigegeben. */
  beenden(): void {
    this.zu = true;
    this.rahmenWeg();
  }

  private verbunden(): Promise<Leitung> {
    if (this.zu) return Promise.reject(new PluginFehler(tr`„${this.plugin.name}“ wurde beendet.`, { code: "gestoert" }));
    if (this.leitung && !this.leitung.geschlossen) return Promise.resolve(this.leitung);
    return (this.start ??= this.starten().finally(() => {
      this.start = null;
    }));
  }

  private async starten(): Promise<Leitung> {
    if (this.zu) throw new PluginFehler(tr`„${this.plugin.name}“ wurde beendet.`, { code: "gestoert" });
    const jetzt = Date.now();
    this.starts = this.starts.filter((t) => jetzt - t < 60_000);
    if (this.starts.length >= this.zeiten.starts) throw new PluginFehler(tr`„${this.plugin.name}“ ist gestört: das Plugin musste zu oft neu gestartet werden.`, { code: "gestoert" });
    this.starts.push(jetzt);
    for (let versuch = 0; ; versuch++) {
      try {
        if (!this.steuer || !(await this.lebt())) await this.rahmenStarten();
        return await this.laden();
      } catch (e) {
        if (!(e instanceof Tot) || versuch > 0) throw e instanceof Tot ? new PluginFehler(tr`Die Zelle für „${this.plugin.name}“ startet nicht.`, { code: "gestoert" }) : e;
        this.rahmenWeg(); // die Seite der Zelle antwortet nicht mehr: ein frischer iframe, ein zweiter Versuch
      }
    }
  }

  private async rahmenStarten(): Promise<void> {
    this.rahmenWeg();
    // Inzwischen beendet (Ausschalten während eines Starts): keinen neuen Rahmen anlegen, der dann verwaist läge
    if (this.zu) throw new PluginFehler(tr`„${this.plugin.name}“ wurde beendet.`, { code: "gestoert" });
    const rahmen = document.createElement("iframe");
    rahmen.setAttribute("sandbox", "allow-scripts");
    rahmen.setAttribute("aria-hidden", "true");
    rahmen.name = `zelle-${this.plugin.id}`;
    rahmen.hidden = true;
    rahmen.style.display = "none";
    const geladen = new Promise<void>((ja) => rahmen.addEventListener("load", () => ja(), { once: true }));
    // Auch im gemeinsamen Host ein eigener iframe je Plugin: eigenes Dokument, eigene Herkunft, eigener Steuer-Port
    rahmen.src = `app://${this.host}/zelle.html`;
    document.body.append(rahmen);
    this.rahmen = rahmen;
    this.rahmenNr++;
    try {
      await mitFrist(geladen, this.zeiten.seite);
      if (this.rahmen !== rahmen || !rahmen.contentWindow) throw new Tot();
      const kanal = new MessageChannel();
      const steuer = kanal.port1;
      const da = new Promise<void>((ja) => {
        this.da = ja;
      });
      steuer.onmessage = (ev: MessageEvent) => this.steuerNachricht(steuer, ev.data);
      this.steuer = steuer;
      // Die Zelle hat eine undurchsichtige Herkunft – ein Ziel außer "*" gibt es nicht. Die Nachricht trägt nur den Port.
      rahmen.contentWindow.postMessage({ art: "start", api: 1 }, "*", [kanal.port2]);
      await mitFrist(da, this.zeiten.da);
    } catch {
      if (this.rahmen === rahmen) this.rahmenWeg();
      throw new PluginFehler(tr`Die Zelle für „${this.plugin.name}“ startet nicht.`, { code: "gestoert" });
    } finally {
      this.da = null;
    }
  }

  private async laden(): Promise<Leitung> {
    const steuer = this.steuer;
    if (!steuer) throw new Tot();
    const kanal = new MessageChannel();
    const leitung: Leitung = new Leitung(kanal.port1, {
      fristen: this.o.fristen,
      grenzen: this.o.grenzen,
      beiStoerung: (art, text) => this.gestoert(leitung, art, text),
      // Mitgelieferte: eine Absage des Kerns beim Bau steht wie bei einem eingebauten Befehl da (ohne Stelle)
      kernFehlerOhneOrt: this.plugin.mitgeliefert === true,
    });
    this.beiWorkerFehler = (text) => leitung.schliessen(tr`„${this.plugin.name}“ startet nicht: ${text}`);
    let erzeuger: readonly Beschreibung[];
    try {
      steuer.postMessage({ art: "laden", code: this.code }, [kanal.port2]);
      erzeuger = await mitFrist(leitung.bereit, this.zeiten.bereit);
    } catch (e) {
      leitung.schliessen();
      if (e instanceof Zeit) {
        if (!(await this.lebt())) throw new Tot();
        this.workerEnde();
        const f = new PluginFehler(tr`„${this.plugin.name}“ startet nicht: keine Anmeldung nach ${Math.round(this.zeiten.bereit / 1000)} s.`);
        konsoleFehler(this.plugin.id, "start", f);
        throw f;
      }
      this.workerEnde();
      if (!(e instanceof Tot)) konsoleFehler(this.plugin.id, "start", e); // Tot: der Rahmen startet gleich neu
      throw e;
    } finally {
      this.beiWorkerFehler = null;
    }
    const abdruck = JSON.stringify(erzeuger);
    if (this.zu || (this.erzeuger && abdruck !== this.abdruck)) {
      leitung.schliessen();
      this.workerEnde();
      // „anders“: der Code meldet andere Erzeuger an (Autorenschleife: neue Parameter) – dann ganz neu laden, kein Fehler
      throw new PluginFehler(this.zu ? tr`„${this.plugin.name}“ wurde beendet.` : tr`„${this.plugin.name}“ meldet nach dem Neustart andere Erzeuger an.`, { code: this.zu ? "gestoert" : "anders" });
    }
    this.erzeuger = erzeuger;
    this.abdruck = abdruck;
    this.leitung = leitung;
    return leitung;
  }

  // Die Leitung hat das Plugin aufgegeben: Worker beenden. Der nächste Ruf startet ihn neu.
  private gestoert(leitung: Leitung, art: string, text: string): void {
    if (this.leitung === leitung) this.leitung = null;
    this.workerEnde();
    console.warn(`Plugin „${this.plugin.name}“ gestört (${art}): ${text}`);
    konsoleSchreiben(this.plugin.id, { art: "stoerung", text: tr`Gestört (${art}): ${text}` });
  }

  private workerEnde(): void {
    try {
      this.steuer?.postMessage({ art: "ende" });
    } catch {}
  }

  private lebt(): Promise<boolean> {
    const steuer = this.steuer;
    if (!steuer) return Promise.resolve(false);
    const nr = ++this.pingNr;
    return new Promise((ja) => {
      const fertig = (lebt: boolean) => {
        clearTimeout(uhr);
        this.pongs.delete(nr);
        ja(lebt);
      };
      const uhr = setTimeout(() => fertig(false), this.zeiten.ping);
      this.pongs.set(nr, () => fertig(true));
      try {
        steuer.postMessage({ art: "ping", nr });
      } catch {
        fertig(false);
      }
    });
  }

  private steuerNachricht(port: MessagePort, n: unknown): void {
    if (port !== this.steuer || n === null || typeof n !== "object") return;
    const m = n as { art?: unknown; nr?: unknown; text?: unknown };
    if (m.art === "da") this.da?.();
    else if (m.art === "pong" && typeof m.nr === "number") this.pongs.get(m.nr)?.();
    else if (m.art === "worker-fehler") {
      const text = kurzText(m.text, 500);
      if (this.beiWorkerFehler) this.beiWorkerFehler(text);
      else console.warn(`Plugin „${this.plugin.name}“: ${text}`);
      konsoleSchreiben(this.plugin.id, { art: "worker", text });
    }
  }

  private rahmenWeg(): void {
    this.leitung?.schliessen();
    this.leitung = null;
    if (this.steuer) {
      this.steuer.onmessage = null;
      this.steuer.close();
    }
    this.steuer = null;
    this.rahmen?.remove();
    this.rahmen = null;
  }
}

const zellen = new Map<string, Zelle>();

/** Startet die Zelle eines Plugins und wartet auf dessen Anmeldung. Eine laufende Zelle derselben Kennung wird ersetzt. */
export async function zelleStarten(plugin: ZellenPlugin, o: ZellenOptionen = {}): Promise<Zelle> {
  if (!ID.test(plugin.id)) throw new PluginFehler(ID_TEXT);
  zellen.get(plugin.id)?.beenden();
  const zelle = new Zelle(plugin, o);
  zellen.set(plugin.id, zelle);
  try {
    await zelle.beschreibungen();
  } catch (e) {
    zelle.beenden();
    if (zellen.get(plugin.id) === zelle) zellen.delete(plugin.id);
    throw e;
  }
  return zelle;
}

export const zelleVon = (id: string): Zelle | undefined => zellen.get(id);

export function zelleBeenden(id: string): void {
  zellen.get(id)?.beenden();
  zellen.delete(id);
}

// ── Laden: Zelle starten und die Erzeuger des Plugins über die Brücke (bruecke.ts) beim Kern anmelden ──

const geladen = new Map<string, Abmelden>();

/**
 * Lädt ein Plugin: startet seine Zelle und meldet seine Erzeuger als Befehle an. Liefert die Kennungen der Befehle.
 * Ein schon geladenes Plugin derselben Kennung wird vorher entladen. Scheitert die Anmeldung (falsche Beschreibung,
 * vergebene Art), läuft danach weder die Zelle noch ist etwas angemeldet.
 */
export async function pluginLaden(plugin: ZellenPlugin, o: ZellenOptionen = {}): Promise<readonly string[]> {
  pluginEntladen(plugin.id);
  // Was jetzt noch unter dieser Id angemeldet ist, ist ein eingebautes Plugin (src/plugins/mitgeliefert.ts):
  // registriere gäbe sonst still dessen Abmelden zurück, und das nächste Entladen würfe das eingebaute hinaus
  if (angemeldetePlugins().some((p) => p.id === plugin.id)) throw new PluginFehler(tr`Die Kennung „${plugin.id}“ gehört einem eingebauten Plugin – ein Zell-Plugin braucht eine eigene.`, { code: "vergeben" });
  const zelle = await zelleStarten(plugin, plugin.mitgeliefert ? { ...o, grenzen: { ...MITGELIEFERT_RAHMEN.grenzen, ...o.grenzen }, fristen: { ...MITGELIEFERT_RAHMEN.fristen, ...o.fristen } } : o);
  try {
    const abmelden = await zellenPluginAnmelden(zelle);
    if (zellen.get(plugin.id) !== zelle) {
      abmelden(); // inzwischen ersetzt oder beendet
      throw new PluginFehler(tr`„${plugin.name}“ wurde beendet.`, { code: "gestoert" });
    }
    geladen.set(plugin.id, abmelden);
  } catch (e) {
    if (zellen.get(plugin.id) === zelle) zelleBeenden(plugin.id);
    // Fehler der Brücke (Parameter, Art, Befehlslänge, vergebene Art) – die des Starts stehen schon in der Konsole
    if (!(e instanceof PluginFehler && e.code === "gestoert")) konsoleFehler(plugin.id, "start", e);
    throw e;
  }
  return (await zelle.beschreibungen()).map((b) => zellenBefehlFuer(plugin, b.art));
}

/** Meldet die Befehle und Erzeuger des Plugins ab und beendet seine Zelle. Objekte in der Szene bleiben, wie sie sind. */
export function pluginEntladen(id: string): void {
  const abmelden = geladen.get(id);
  geladen.delete(id);
  try {
    abmelden?.();
  } finally {
    zelleBeenden(id);
  }
}

// ── Test-Schnittstelle (nur im Testmodus): alles über Kennungen und Daten, damit Playwright es rufen kann ──

export interface ZellenTest {
  starten(plugin: ZellenPlugin, o?: Pick<ZellenOptionen, "fristen" | "start" | "grenzen">): Promise<readonly Beschreibung[]>;
  plan(id: string, art: string, p: unknown): Promise<PluginPlan>;
  bauen(id: string, art: string, plan: unknown, o?: { abbrechenNach?: number; stufe?: "umriss" | "voll" }): Promise<{ bau: PluginBau; fortschritt: number }>;
  beenden(id: string): void;
  zustand(id: string): Zelle["zustand"] | null;
  /** Wie im Betrieb: Zelle starten und die Erzeuger als Befehle anmelden – liefert die Befehls-Kennungen. */
  laden(plugin: ZellenPlugin, o?: Pick<ZellenOptionen, "fristen" | "start" | "grenzen">): Promise<readonly string[]>;
  entladen(id: string): void;
  /** Löst auf, sobald der Start der Plugins dieser Sitzung durch ist (jedes geladen, abgewählt oder gescheitert). */
  gestartet(): Promise<void>;
}

declare global {
  interface Window {
    __fwZelle?: ZellenTest;
  }
}

const noetig = (id: string): Zelle => {
  const z = zellen.get(id);
  if (!z) throw new Error(tr`Zelle „${id}“ läuft nicht`);
  return z;
};

export function zellenTestAnmelden(gestartet: () => Promise<void> = () => Promise.resolve()): void {
  if (!testmodus()) return;
  window.__fwZelle = {
    starten: async (plugin, o) => (await zelleStarten(plugin, o)).beschreibungen(),
    plan: (id, art, p) => noetig(id).plan(art, p),
    async bauen(id, art, plan, o = {}) {
      const ab = new AbortController();
      const uhr = o.abbrechenNach === undefined ? null : setTimeout(() => ab.abort(), o.abbrechenNach);
      let fortschritt = 0;
      try {
        const bau = await noetig(id).bauen(art, plan, { signal: ab.signal, stufe: o.stufe, fortschritt: () => fortschritt++ });
        return { bau, fortschritt };
      } finally {
        if (uhr !== null) clearTimeout(uhr);
      }
    },
    beenden: zelleBeenden,
    zustand: (id) => zellen.get(id)?.zustand ?? null,
    laden: pluginLaden,
    entladen: pluginEntladen,
    gestartet,
  };
}
