// Die Leitung (docs/plugins.md#bausteine): das Kern-seitige Ende des Ports zu einer Zelle. Auf der anderen Seite
// sitzt die Laufzeit (electron/zelle/laufzeit.js) – im Worker des Plugins, also in dessen Hand. Deshalb gilt hier:
// jede Nachricht ist ungeprüft, bis sie geprüft ist. Die Leitung
//   - nimmt die Anmeldung entgegen (bereit) und reicht sie nur als eingefrorene Daten weiter,
//   - ruft plan/kurz/migrieren/bauen und wartet mit Frist auf die Antwort,
//   - bedient Kern-Anfragen des Plugins – nur während eines Baus, nur über dessen Vermittler,
//   - meldet eine Störung, wenn das Plugin hängt, einen Abbruch nicht bestätigt oder den Port flutet.
// Nach einer Störung ist die Leitung zu; der Wirt (wirt.ts) beendet den Worker und startet bei Bedarf neu.

import { type Handle, KernFehler, type KernV2, type Matrix4, type Vec3 } from "../kern2/protokoll.ts";
import { istHandle } from "../kern2/umschreiben.ts";
import type { TeilCache } from "../werkzeuge/werkzeugbau.ts";
import { datenLaenge, kurzText } from "./daten.ts";
import { Vermittler, type VermittlerOptionen } from "./vermittler.ts";
import { tr } from "../sprache/sprache.ts";
import { trPlugin } from "../sprache/plugins.ts";

export { datenLaenge };

// Passt auf den MessagePort des Browsers wie auf den von Node (Tests). `never` am Parameter: so lässt sich jeder
// Port zuweisen, gleich welches Ereignis er meldet; die Leitung setzt ihren Empfänger selbst.
export interface ZellenPort {
  postMessage(nachricht: unknown): void;
  onmessage: ((ev: never) => void) | null;
  close(): void;
}

export const FRISTEN = {
  plan: 5_000, // Rechenzeit des Plugins für plan/kurz/migrieren
  bauen: 60_000, // Rechenzeit des Plugins für einen Bau – die Zeit, in der der Kern rechnet, zählt nicht
  abbruch: 3_000, // so lange darf die Bestätigung eines Abbruchs dauern
  kappe: 15 * 60_000, // ein Ruf dauert nie länger, auch nicht mit Kern-Zeit
};
const FLUT = { verirrt: 1000, jeRuf: 100_000, meldungen: 5000 };
// Mitgelieferte Plugins kommen mit Formwerk (geprüft wie der Kern): größere Mengen – große Gridfinity-Platten mit
// Hunderten Kacheln und Tausenden Magnettaschen – und eine längere Kappe; die Frist für die Rechenzeit bleibt
export const MITGELIEFERT_RAHMEN = Object.freeze({ grenzen: Object.freeze({ teile: 4096, handles: 65_536, anfragen: 400_000 }), fristen: Object.freeze({ kappe: 60 * 60_000 }) });
// Wie bruecke.ts ART und electron/zelle/laufzeit.js (bruecke-test hält die drei gleich)
export const ART = /^(?!.*--)(?!.*-\d)[a-z](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

export type Stoerung = "frist" | "abbruch" | "flut";

export interface LeitungOptionen {
  fristen?: Partial<typeof FRISTEN>;
  grenzen?: VermittlerOptionen["grenzen"];
  beiStoerung?: (art: Stoerung, text: string) => void;
  /**
   * Mitgelieferte Plugins (wirt.ts): eine Absage des Kerns, die das Plugin durchreicht (Kern-Code), steht ohne
   * „(plugin.js:Z)“ in der Meldung – wie bei einem eingebauten Befehl („Das Ergebnis ist kein gültiger Körper“). Die
   * Stellen bleiben am Fehler (Konsole). Eigene Fehler des Plugins tragen ihre Stelle weiter.
   */
  kernFehlerOhneOrt?: boolean;
}

/** Was der Kern von einem Erzeuger eines Plugins weiß: nur Daten. `hat` sagt, welche Funktionen es in der Zelle gibt. */
export interface Beschreibung {
  readonly art: string;
  readonly version: number;
  readonly name: string;
  readonly parameter: Readonly<Record<string, unknown>>;
  readonly hinweis?: unknown;
  readonly info?: unknown;
  readonly hilfe?: unknown;
  readonly katalog?: unknown;
  readonly taste?: unknown;
  readonly masse?: unknown;
  readonly kopplung?: unknown;
  readonly mehrteilVorschau?: unknown;
  readonly beispiele?: unknown;
  readonly stufen?: unknown; // true: bauen kennt o.stufe "umriss" (schnelle Vorschau)
  readonly hat: { readonly plan: boolean; readonly kurz: boolean; readonly migrieren: boolean; readonly fragen?: boolean; readonly normalisieren?: boolean };
}

export interface PluginInfo {
  name?: string;
  wert: string;
}
export interface PluginTeil {
  rolle: string;
  name: string;
  handle: Handle;
  anordnung?: Matrix4;
  druckOben?: Vec3;
  druckbar?: boolean;
  geliehen?: true; // vom Vermittler gesetzt: das Handle kommt aus dem Teil-Cache und gehört weiter ihm
}
export interface PluginBau {
  teile: PluginTeil[];
  info: PluginInfo[];
  hinweise: string[];
}
export interface PluginPlan {
  plan: unknown;
  info: PluginInfo[];
  hinweise: string[];
  // "umriss": der volle Körper ist für die automatische Vorschau zu teuer (Erzeuger mit Stufen) – sonst "voll"
  vorschau: "voll" | "umriss";
  fragen?: unknown; // was fragen(p) des Plugins für diese Werte liefert – ungeprüft bis auf die Größe (bruecke.ts prüft)
}

/**
 * Fehler aus einem Plugin oder über ein Plugin. code: "abgebrochen" (Abbruch durch den Kern), "gestoert", sonst ein
 * Kern-Code. stapel: Stellen in plugin.js („plugin.js:42:7 in bauen“), oberste zuerst – für die Plugin-Konsole.
 */
export class PluginFehler extends Error {
  readonly feld?: string;
  readonly code?: string;
  readonly stapel?: readonly string[];
  readonly nutzer?: true; // fw.fehler: eine Absage an den Nutzer (falsche Werte), kein Fehler im Plugin
  constructor(text: string, o: { feld?: string; code?: string; stapel?: readonly string[]; nutzer?: boolean } = {}) {
    super(text);
    this.name = "PluginFehler";
    this.feld = o.feld;
    this.code = o.code;
    if (o.stapel?.length) this.stapel = o.stapel;
    if (o.nutzer) this.nutzer = true;
  }
}

// Der Stapel kommt als Text aus der Zelle (Plugin-Gebiet): nur Zeilen genau dieser Form, höchstens 10
const STAPEL_ZEILE = /^plugin\.js:\d{1,7}:\d{1,7}(?: in [\w$.<>-]{1,60})?$/;
export function stapelLesen(roh: unknown): string[] | undefined {
  if (typeof roh !== "string" || roh.length > 4000) return undefined;
  const zeilen = roh.split("\n").filter((z) => STAPEL_ZEILE.test(z)).slice(0, 10);
  return zeilen.length ? zeilen : undefined;
}
// „… (plugin.js:42)“ – die oberste Stelle an der Meldung (Info-Zeile, Fern-Fehler), wenn kein Feld sie schon verortet
const mitOrt = (text: string, stapel: readonly string[] | undefined) => (stapel?.length ? `${text} (${stapel[0].split(":").slice(0, 2).join(":")})` : text);

export interface RufOptionen {
  signal?: AbortSignal;
  frist?: number;
  /** Mit Kern: das Plugin darf während dieses Rufs Kern-Anfragen stellen (über einen eigenen Vermittler). */
  kern?: KernV2;
  belegen?: (h: Handle) => void;
  fortschritt?: (anteil: number, text?: string) => void;
  /** Teil-Cache des Laufs für kern.cache und geliehene Körper (nur mit Kern). */
  cache?: TeilCache;
  /** Prüft das Ergebnis, bevor der Vermittler schließt (z. B. Handles übernehmen). */
  abschluss?: (r: unknown, v: Vermittler | undefined) => unknown;
}

type Feld = Record<string, unknown>;
type Uhr = ReturnType<typeof setTimeout>;
const istFeld = (w: unknown): w is Feld => w !== null && typeof w === "object" && !Array.isArray(w);
const KERN_CODES: ReadonlySet<string> = new Set(["ungueltige_eingabe", "nicht_gefunden", "geometrie_fehlgeschlagen", "nicht_unterstuetzt", "kern_abgestuerzt"]);

interface Lauf {
  id: number;
  ja(r: unknown): void;
  nein(e: Error): void;
  o: RufOptionen;
  vermittler?: Vermittler;
  rest: number; // übrige Rechenzeit des Plugins (ms)
  seit: number;
  uhr: Uhr | null;
  kappe: Uhr | null;
  kernOffen: number;
  nachrichten: number;
  meldungen: number;
  abgebrochen: boolean;
  fertig: boolean;
  beiAbbruch: () => void;
}

const einfrieren = <T>(w: T): T => {
  if (w !== null && typeof w === "object") {
    for (const x of Object.values(w)) einfrieren(x);
    Object.freeze(w);
  }
  return w;
};

const ANMELDUNG_MAX = 256 * 1024; // Zeichen (als JSON)
// Die Anmeldung: über JSON gezogen (danach gibt es nur noch Listen, schlichte Objekte und einfache Werte, keine
// Kreise) und auf das Nötigste geprüft. Die Parameter selbst prüft, wer daraus Schema und Felder baut.
export function beschreibungenPruefen(roh: unknown): readonly Beschreibung[] {
  let text: string | undefined;
  // Erst die begrenzte Schätzung (datenLaenge): JSON.stringify sieht nur, was ausgeschrieben klein bleibt
  if (datenLaenge(roh, ANMELDUNG_MAX) <= ANMELDUNG_MAX) {
    try {
      text = JSON.stringify(roh);
    } catch {
      text = undefined;
    }
  }
  if (typeof text !== "string" || text.length > ANMELDUNG_MAX) throw new PluginFehler(tr("Die Anmeldung des Plugins ist nicht lesbar oder zu groß."));
  const liste: unknown = JSON.parse(text);
  if (!Array.isArray(liste) || liste.length > 64) throw new PluginFehler(tr("Die Anmeldung des Plugins ist keine Liste von Erzeugern."));
  const arten = new Set<string>();
  for (const d of liste as unknown[]) {
    if (!istFeld(d)) throw new PluginFehler(tr("Die Anmeldung des Plugins enthält etwas, das kein Erzeuger ist."));
    if (typeof d.art !== "string" || !ART.test(d.art)) throw new PluginFehler(tr("Ein Erzeuger des Plugins hat keine gültige Art."));
    if (arten.has(d.art)) throw new PluginFehler(tr`Das Plugin meldet „${d.art}“ doppelt an.`);
    arten.add(d.art);
    if (typeof d.version !== "number" || !Number.isInteger(d.version) || d.version < 1) throw new PluginFehler(tr`${d.art}: die Version muss eine ganze Zahl ab 1 sein.`);
    if (typeof d.name !== "string" || !d.name || d.name.length > 80) throw new PluginFehler(tr`${d.art}: der Name fehlt oder ist zu lang.`);
    if (!istFeld(d.parameter)) throw new PluginFehler(tr`${d.art}: die Parameter fehlen.`);
    const hat = d.hat;
    if (!istFeld(hat) || typeof hat.plan !== "boolean" || typeof hat.kurz !== "boolean" || typeof hat.migrieren !== "boolean" || (hat.fragen !== undefined && typeof hat.fragen !== "boolean") || (hat.normalisieren !== undefined && typeof hat.normalisieren !== "boolean")) throw new PluginFehler(tr`${d.art}: die Anmeldung ist unvollständig.`);
  }
  return einfrieren(liste as Beschreibung[]);
}

function infoPruefen(roh: unknown): PluginInfo[] {
  if (roh === undefined || roh === null) return [];
  if (!Array.isArray(roh) || roh.length > 64) throw new PluginFehler(tr("info muss eine (kurze) Liste von { name?, wert } sein."));
  return (roh as unknown[]).map((z) => {
    if (!istFeld(z) || typeof z.wert !== "string" || (z.name !== undefined && typeof z.name !== "string")) throw new PluginFehler(tr("info muss eine Liste von { name?, wert } sein."));
    return z.name === undefined ? { wert: z.wert.slice(0, 500) } : { name: z.name.slice(0, 200), wert: z.wert.slice(0, 500) };
  });
}

const zahlen = (w: unknown, n: number): w is number[] => Array.isArray(w) && w.length === n && w.every((x) => typeof x === "number" && Number.isFinite(x));

function hinweisePruefen(h: unknown): string[] {
  if (h !== undefined && h !== null && (!Array.isArray(h) || h.length > 32 || !h.every((x) => typeof x === "string"))) throw new PluginFehler(tr("hinweise muss eine (kurze) Liste von Texten sein."));
  return ((h ?? []) as string[]).map((x) => x.slice(0, 500));
}

// Das Ergebnis eines Baus: geprüft, und seine Körper gehen vom Bau an den Kern über. Was das Plugin sonst noch
// angelegt hat, gibt der Vermittler beim Schließen frei. Teile dürfen sich einen Körper teilen (eine Serie gleicher
// Kacheln); ein Körper aus dem Teil-Cache bleibt beim Cache (geliehen). Rollen sind im Satz eindeutig.
function bauPruefen(roh: unknown, v: Vermittler | undefined): PluginBau {
  if (!v) throw new PluginFehler(tr("Ein Bau braucht den Kern."));
  if (!istFeld(roh) || !Array.isArray(roh.teile)) throw new PluginFehler(tr("bauen muss { teile: [ { rolle, name, handle } ] } liefern."));
  const liste = roh.teile as unknown[];
  if (liste.length < 1 || liste.length > v.teileGrenze) throw new PluginFehler(liste.length ? tr("bauen liefert zu viele Teile.") : tr("bauen liefert kein Teil."));
  const rollen = new Set<string>();
  const teile = liste.map((t): PluginTeil => {
    if (!istFeld(t) || typeof t.rolle !== "string" || typeof t.name !== "string") throw new PluginFehler(tr("Jedes Teil braucht rolle und name."));
    if (!istHandle(t.handle)) throw new PluginFehler(tr`Teil „${kurzText(t.name, 40)}“ nennt keinen Körper.`);
    const teil: PluginTeil = { rolle: t.rolle.slice(0, 80), name: t.name.slice(0, 200), handle: t.handle };
    if (rollen.has(teil.rolle)) throw new PluginFehler(tr`Die Rolle „${kurzText(teil.rolle, 40)}“ steht doppelt im Ergebnis – jedes Teil braucht eine eigene.`);
    rollen.add(teil.rolle);
    if (v.istGeliehen(t.handle)) teil.geliehen = true;
    if (t.anordnung !== undefined) {
      if (!zahlen(t.anordnung, 16)) throw new PluginFehler(tr`Teil „${teil.name}“: anordnung muss aus 16 Zahlen bestehen.`);
      teil.anordnung = [...t.anordnung];
    }
    if (t.druckOben !== undefined) {
      if (!zahlen(t.druckOben, 3)) throw new PluginFehler(tr`Teil „${teil.name}“: druckOben muss aus 3 Zahlen bestehen.`);
      teil.druckOben = [t.druckOben[0], t.druckOben[1], t.druckOben[2]];
    }
    if (t.druckbar !== undefined) {
      if (typeof t.druckbar !== "boolean") throw new PluginFehler(tr`Teil „${teil.name}“: druckbar muss ja oder nein sein.`);
      teil.druckbar = t.druckbar;
    }
    return teil;
  });
  const info = infoPruefen(roh.info);
  const hinweise = hinweisePruefen(roh.hinweise);
  try {
    v.uebernehmen([...new Set(teile.map((t) => t.handle))]);
  } catch (e) {
    throw new PluginFehler((e as Error).message, { code: "nicht_gefunden" });
  }
  return { teile, info, hinweise };
}

const FRAGEN_MAX = 64 * 1024; // Zeichen (als JSON)
// normalisieren(p) darf alle Werte zurückgeben: 100 Parameter mit je 1000 Zeichen Text (bruecke.ts BRUECKE_GRENZEN) sind
// schon gut 100 000 Zeichen – die Grenze liegt mit Abstand darüber (bruecke-test hält beides zusammen)
export const NORMAL_MAX = 512 * 1024;

// fragen(p) als Daten, höchstens FRAGEN_MAX Zeichen (null: das Plugin hat kein fragen). Erst die begrenzte Schätzung
// (sie liegt nie über der wahren Länge), dann genau: JSON.stringify sieht nur, was ausgeschrieben klein bleibt
function fragenGroesse(roh: unknown): unknown {
  if (roh === undefined || roh === null) return null;
  let laenge = Infinity;
  if (datenLaenge(roh, FRAGEN_MAX) <= FRAGEN_MAX) {
    try {
      laenge = JSON.stringify(roh).length;
    } catch {}
  }
  if (!(laenge <= FRAGEN_MAX)) throw new PluginFehler(tr("fragen(p) liefert zu viel oder etwas, das keine Daten sind."));
  return roh;
}

// normalisieren(p): die geänderten Werte (oder alle) als Daten in Grenzen – Schlüssel und Werte prüft die Brücke
function normalGroesse(roh: unknown): unknown {
  if (roh === undefined || roh === null) return null;
  if (!(datenLaenge(roh, NORMAL_MAX) <= NORMAL_MAX)) throw new PluginFehler(tr("normalisieren(p) liefert zu viel oder etwas, das keine Daten sind."));
  return roh;
}

function planPruefen(roh: unknown): PluginPlan {
  if (!istFeld(roh) || !("plan" in roh)) throw new PluginFehler(tr("plan muss { plan } liefern."));
  if (roh.vorschau !== undefined && roh.vorschau !== null && roh.vorschau !== "voll" && roh.vorschau !== "umriss") throw new PluginFehler(tr('vorschau ist "voll" oder "umriss".'));
  const aus: PluginPlan = { plan: roh.plan, info: infoPruefen(roh.info), hinweise: hinweisePruefen(roh.hinweise), vorschau: roh.vorschau === "umriss" ? "umriss" : "voll" };
  const fragen = fragenGroesse(roh.fragen);
  if (fragen !== null) aus.fragen = fragen;
  return aus;
}

export class Leitung {
  /** Die Erzeuger des Plugins – sobald es geladen ist. Scheitert, wenn es nicht startet oder Unlesbares anmeldet. */
  readonly bereit: Promise<readonly Beschreibung[]>;
  private readonly port: ZellenPort;
  private readonly o: LeitungOptionen;
  private readonly fristen: typeof FRISTEN;
  private readonly laeufe = new Map<number, Lauf>();
  private bereitJa!: (b: readonly Beschreibung[]) => void;
  private bereitNein!: (e: Error) => void;
  private gemeldet = false;
  private naechste = 1;
  private verirrt = 0;
  private zu = false;

  constructor(port: ZellenPort, o: LeitungOptionen = {}) {
    this.port = port;
    this.o = o;
    this.fristen = { ...FRISTEN, ...o.fristen };
    this.bereit = new Promise((ja, nein) => {
      this.bereitJa = ja;
      this.bereitNein = nein;
    });
    this.bereit.catch(() => {}); // wer nicht wartet, bekommt keine unbehandelte Ablehnung
    port.onmessage = (ev: { data: unknown }) => this.empfangen(ev.data);
  }

  get geschlossen(): boolean {
    return this.zu;
  }
  /** Laufende Rufe (abgebrochene, deren Bestätigung aussteht, zählen mit). */
  get offen(): number {
    return this.laeufe.size;
  }

  async plan(art: string, p: unknown, o: Pick<RufOptionen, "signal" | "frist"> = {}): Promise<PluginPlan> {
    return (await this.rufen("plan", { art, p }, { ...o, abschluss: planPruefen })) as PluginPlan;
  }
  /** Nur der Dialog zu Werten (fragen(p) des Plugins), ohne Plan – ungeprüft bis auf die Größe (bruecke.ts prüft). */
  async fragen(art: string, p: unknown, o: Pick<RufOptionen, "signal" | "frist"> = {}): Promise<unknown> {
    return this.rufen("fragen", { art, p }, { ...o, abschluss: fragenGroesse });
  }
  /** Werte angleichen (normalisieren(p) des Plugins) – ungeprüft bis auf die Größe (bruecke.ts prüft). */
  async normalisieren(art: string, p: unknown, o: Pick<RufOptionen, "signal" | "frist"> = {}): Promise<unknown> {
    return this.rufen("normalisieren", { art, p }, { ...o, abschluss: normalGroesse });
  }
  async kurz(art: string, p: unknown): Promise<string | null> {
    const r = await this.rufen("kurz", { art, p });
    return typeof r === "string" ? r.slice(0, 200) : null;
  }
  /** Parameter einer älteren Version → aktuelle. Das Ergebnis ist ungeprüft (das Schema prüft der Aufrufer). */
  migrieren(art: string, alt: unknown, von: number): Promise<unknown> {
    return this.rufen("migrieren", { art, alt, von });
  }
  async bauen(
    art: string,
    plan: unknown,
    o: { kern: KernV2; stufe?: "umriss" | "voll" } & Pick<RufOptionen, "signal" | "frist" | "belegen" | "fortschritt" | "cache">,
  ): Promise<PluginBau> {
    const { stufe, ...rest } = o;
    return (await this.rufen("bauen", { art, plan, stufe: stufe ?? "voll" }, { frist: this.fristen.bauen, ...rest, abschluss: bauPruefen })) as PluginBau;
  }

  rufen(m: "plan" | "fragen" | "normalisieren" | "kurz" | "migrieren" | "bauen", p: unknown, o: RufOptionen = {}): Promise<unknown> {
    return new Promise((ja, nein) => {
      if (this.zu) return nein(new PluginFehler(tr("Das Plugin läuft nicht."), { code: "gestoert" }));
      if (o.signal?.aborted) return nein(new PluginFehler("abgebrochen", { code: "abgebrochen" }));
      const id = this.naechste++;
      const lauf: Lauf = {
        id,
        ja,
        nein,
        o,
        vermittler: o.kern ? new Vermittler(o.kern, { belegen: o.belegen, grenzen: this.o.grenzen, cache: o.cache }) : undefined,
        rest: o.frist ?? this.fristen.plan,
        seit: 0,
        uhr: null,
        kappe: null,
        kernOffen: 0,
        nachrichten: 0,
        meldungen: 0,
        abgebrochen: false,
        fertig: false,
        beiAbbruch: () => this.abbrechen(lauf),
      };
      try {
        this.port.postMessage({ art: "ruf", id, m, p });
      } catch (e) {
        void lauf.vermittler?.schliessen();
        return nein(new PluginFehler(tr`Der Ruf lässt sich nicht übertragen: ${kurzText((e as Error)?.message ?? e, 200)}`));
      }
      this.laeufe.set(id, lauf);
      o.signal?.addEventListener("abort", lauf.beiAbbruch, { once: true });
      lauf.kappe = setTimeout(() => this.stoerung("frist", tr("Das Plugin braucht zu lange.")), this.fristen.kappe);
      this.uhrStellen(lauf);
    });
  }

  /**
   * Leitung beenden: laufende Rufe scheitern (code "gestoert", beim Neuladen durch den Wirt "abgebrochen" – das ist
   * kein Fehler des Plugins und landet nicht in der Konsole), ihre Körper werden freigegeben. Mehrfach erlaubt.
   */
  schliessen(grund = tr("Das Plugin wurde beendet."), code: "gestoert" | "abgebrochen" = "gestoert"): void {
    if (this.zu) return;
    this.zu = true;
    for (const lauf of this.laeufe.values()) {
      const offen = !lauf.abgebrochen;
      this.ende(lauf);
      const fertig = lauf.vermittler?.schliessen() ?? Promise.resolve();
      if (offen) void fertig.then(() => lauf.nein(new PluginFehler(grund, { code })));
    }
    this.laeufe.clear();
    this.bereitNein(new PluginFehler(grund, { code: "gestoert" }));
    this.port.onmessage = null;
    try {
      this.port.close();
    } catch {}
  }

  private stoerung(art: Stoerung, text: string): void {
    if (this.zu) return;
    this.schliessen(text);
    this.o.beiStoerung?.(art, text);
  }

  private irr(): void {
    if (++this.verirrt > FLUT.verirrt) this.stoerung("flut", tr("Das Plugin sendet zu viele ungültige Nachrichten."));
  }

  private senden(n: Feld): void {
    if (this.zu) return;
    try {
      this.port.postMessage(n);
    } catch (e) {
      try {
        this.port.postMessage({ art: "fehler", id: n.id, text: tr`Die Antwort lässt sich nicht übertragen: ${kurzText((e as Error)?.message ?? e, 200)}` });
      } catch {}
    }
  }

  // Die Uhr misst die Rechenzeit des Plugins: sie steht, solange eine Kern-Anfrage des Rufs offen ist
  private uhrStellen(l: Lauf): void {
    l.seit = performance.now();
    l.uhr = setTimeout(() => this.stoerung("frist", tr("Das Plugin antwortet nicht.")), Math.max(0, l.rest));
  }
  private pause(l: Lauf): void {
    if (l.kernOffen++ > 0 || l.abgebrochen || l.uhr === null) return;
    clearTimeout(l.uhr);
    l.uhr = null;
    l.rest -= performance.now() - l.seit;
  }
  private weiter(l: Lauf): void {
    if (--l.kernOffen > 0 || l.abgebrochen || l.fertig) return;
    this.uhrStellen(l);
  }
  private ende(l: Lauf): void {
    l.fertig = true;
    if (l.uhr !== null) clearTimeout(l.uhr);
    if (l.kappe !== null) clearTimeout(l.kappe);
    l.uhr = l.kappe = null;
    l.o.signal?.removeEventListener("abort", l.beiAbbruch);
  }

  // Abbruch durch den Kern: der Aufrufer bekommt sofort Bescheid, die Körper des Baus gehen zurück. Die Zelle muss
  // den Abbruch bestätigen (mit der Antwort oder dem Fehler des Rufs) – sonst rechnet sie womöglich endlos weiter.
  private abbrechen(l: Lauf): void {
    if (l.fertig || l.abgebrochen || this.zu) return;
    l.abgebrochen = true;
    if (l.uhr !== null) clearTimeout(l.uhr);
    l.uhr = setTimeout(() => this.stoerung("abbruch", tr("Das Plugin reagiert nicht auf den Abbruch.")), this.fristen.abbruch);
    void l.vermittler?.schliessen();
    l.nein(new PluginFehler("abgebrochen", { code: "abgebrochen" }));
    this.senden({ art: "abbruch", id: l.id });
  }

  private empfangen(n: unknown): void {
    if (this.zu) return;
    if (!istFeld(n) || typeof n.art !== "string") return this.irr();
    switch (n.art) {
      case "bereit":
        if (this.gemeldet) return this.irr();
        this.gemeldet = true;
        try {
          this.bereitJa(beschreibungenPruefen(n.erzeuger));
        } catch (e) {
          this.schliessen((e as Error).message);
        }
        return;
      case "fehler":
        if (n.id === undefined) {
          if (this.gemeldet) return this.irr();
          this.gemeldet = true;
          return this.schliessen(mitOrt(tr`Das Plugin startet nicht: ${kurzText(n.text, 500)}`, stapelLesen(n.stapel)));
        }
        return this.fertig(n);
      case "antwort":
        return this.fertig(n);
      case "melde":
        return this.meldung(n);
      case "ruf":
        return void this.kernRuf(n);
      default:
        return this.irr();
    }
  }

  private fertig(n: Feld): void {
    const lauf = typeof n.id === "number" ? this.laeufe.get(n.id) : undefined;
    if (!lauf) return this.irr();
    this.laeufe.delete(lauf.id);
    this.ende(lauf);
    this.verirrt = 0;
    if (lauf.abgebrochen) return; // die Bestätigung des Abbruchs – der Aufrufer weiß es längst
    const v = lauf.vermittler;
    void (async () => {
      let r: unknown;
      let f: Error | null = null;
      if (n.art === "antwort") {
        try {
          r = lauf.o.abschluss ? lauf.o.abschluss(n.r, v) : n.r;
        } catch (e) {
          f = e instanceof Error ? e : new PluginFehler(String(e));
        }
      } else {
        // Ein Kern-Fehler, den das Plugin durchreicht, behält seinen Code. „abgebrochen“ vergibt nur der Kern.
        const code = typeof n.code === "string" && KERN_CODES.has(n.code) ? n.code : undefined;
        const feld = typeof n.feld === "string" ? n.feld.slice(0, 100) : undefined;
        // Eine Absage an den Nutzer (fw.fehler) steht ohne Stelle in plugin.js da – wie eine Absage des Kerns; bei
        // mitgelieferten Plugins auch die durchgereichte Absage des Kerns (kernFehlerOhneOrt)
        const nutzer = n.nutzer === true;
        const stapel = nutzer ? undefined : stapelLesen(n.stapel);
        const ohneOrt = feld || nutzer || (code !== undefined && this.o.kernFehlerOhneOrt === true);
        const text = typeof n.text === "string" ? trPlugin(n.text) : n.text; // Absage des Plugins in der Sprache der Oberfläche
        f = new PluginFehler(ohneOrt ? kurzText(text, 500) : mitOrt(kurzText(text, 500), stapel), { feld, code, stapel, nutzer });
      }
      await v?.schliessen();
      if (f) lauf.nein(f);
      else lauf.ja(r);
    })();
  }

  private meldung(n: Feld): void {
    const lauf = typeof n.zu === "number" ? this.laeufe.get(n.zu) : undefined;
    if (!lauf) return this.irr();
    if (++lauf.nachrichten > FLUT.jeRuf || ++lauf.meldungen > FLUT.meldungen) return this.stoerung("flut", tr("Das Plugin sendet zu viele Meldungen."));
    if (lauf.abgebrochen || n.was !== "fortschritt" || typeof n.anteil !== "number" || !Number.isFinite(n.anteil)) return;
    try {
      lauf.o.fortschritt?.(Math.min(1, Math.max(0, n.anteil)), typeof n.text === "string" ? n.text.slice(0, 200) : undefined);
    } catch {}
  }

  // Eine Kern-Anfrage des Plugins. Sie gehört zu einem laufenden Bau (`zu`) – sonst gibt es keinen Kern.
  private async kernRuf(n: Feld): Promise<void> {
    const id = n.id;
    if (typeof id !== "number" || !Number.isFinite(id)) return this.irr();
    const lauf = typeof n.zu === "number" ? this.laeufe.get(n.zu) : undefined;
    const v = lauf?.vermittler;
    const p = n.p;
    if (!lauf || !v || lauf.abgebrochen || n.m !== "kern" || !istFeld(p)) {
      if (!lauf?.abgebrochen) this.irr(); // nach einem Abbruch sind Nachzügler normal
      return this.senden({ art: "fehler", id, text: tr("Der Kern steht einem Plugin nur während eines Baus offen."), code: "abgebrochen" });
    }
    if (++lauf.nachrichten > FLUT.jeRuf) return this.stoerung("flut", tr("Das Plugin stellt zu viele Anfragen."));
    this.pause(lauf);
    let antwort: Feld;
    try {
      antwort = { art: "antwort", id, r: await v.anfrage(p.art, p.daten) };
    } catch (e) {
      const f = e instanceof KernFehler ? e : new KernFehler({ code: "geometrie_fehlgeschlagen", text: kurzText((e as Error)?.message ?? e, 500) });
      antwort = { art: "fehler", id, text: f.message, code: f.code, details: f.details };
    }
    this.weiter(lauf);
    if (!lauf.fertig) this.senden(antwort);
  }
}
