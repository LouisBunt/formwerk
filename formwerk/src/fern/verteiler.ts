// Verteiler der Fernsteuerung in der Oberfläche (kritik §4.8), DOM-frei: nimmt die Aufrufe des Kleber-Ports
// (src/app/fernsteuerung.ts) entgegen, prüft öffentliche Params strikt mit den zod-Schemas aus protokoll.ts, hält
// die Sperre und macht aus Ausnahmen Fehler mit Kürzel. Die Methoden melden ihre Module an (methoden-szene.ts,
// methoden-befehl.ts, app/fernsteuerung.ts).
//
// Sperre: ändernde Aufrufe laufen nacheinander. Der Transport hat dafür schon eine Schlange, gibt sie aber nach
// einem Abbruch spätestens nach seinem Nachlauf frei – die Sperre hier hält, bis die Ausführung wirklich endet.
// Der Nutzer wird nie gesperrt: er kann weiter drehen, wählen und Befehle starten; `fernBelegt` zeigt nur an.

import { signal } from "@preact/signals";
import { Abbruch, aktiv, meldung } from "../befehle/rahmen.ts";
import { KernFehler } from "../kern2/protokoll.ts";
import { GesperrtFehler, SPERRE_STATTDESSEN } from "../szene/sperre.ts";
import {
  type Ergebnis,
  type FernClientInfo,
  type FernFehlerCode,
  type FernOffenBild,
  type InterneMethode,
  type InterneMethoden,
  METHODEN,
  type Methode,
  type Params,
  paramsPruefen,
  FEHLER,
  type Vec3,
} from "./protokoll.ts";

// Fehler mit Kürzel aus FEHLER (gleich FernFehler in electron/fern/methoden.cjs); `daten` landet in error.data
export class FernFehler extends Error {
  readonly kuerzel: FernFehlerCode;
  readonly daten?: Record<string, unknown>;
  constructor(kuerzel: FernFehlerCode, text: string, daten?: Record<string, unknown>) {
    super(text);
    this.name = "FernFehler";
    this.kuerzel = Object.hasOwn(FEHLER, kuerzel) ? kuerzel : "intern";
    this.daten = daten;
  }
}

export interface FernKontext {
  readonly methode: string;
  readonly signal: AbortSignal;
  readonly client: FernClientInfo;
  readonly zeitlimitMs: number; // Frist des Transports (0 = unbekannt)
  // Date.now() beim Eingang in ausfuehren() – die Pause-Frist rechnet ab hier, nicht erst ab dem Ende der Schlange
  readonly eingang?: number;
  // F12 B5: Fortschritt an den Client ($/fortschritt): anteil 0…1, fehlt er, nur Text. ausfuehren() macht ihn
  // monoton; ohne (Tests, alte Kleber) fällt er weg.
  readonly fortschritt?: (anteil: number | undefined, text: string) => void;
  // F12 E: Live-Modus (fern/live.ts) – nur bei ändernden Aufrufen eines Fern-Clients mit Fenster; sonst fehlt er und
  // die Methoden spielen nichts vor (Tests, unsichtbare Instanz)
  readonly live?: LiveKontext;
}

// ── Live-Modus (F12 E): Haken im Verteiler ────────────────────────────────────────────────────────────────
// Welche Teile ein Aufruf zeigen soll: Objekt-Ids, Flächen- und Kanten-Tags je Objekt (wie die Hervorhebung des Prüfbilds)
export interface LiveLeuchten {
  objekte: string[];
  flaechen: [string, number[]][];
  kanten: [string, number[]][];
}
// Was ein Aufruf vorspielt (E2): der Befehl (Knopf oder Suche), Welt-Punkte (höchstens 3 Stopps) und Teile
export interface LiveVorspielPlan {
  befehl: string; // Katalog-Id (oder „objekt.aendern“, „erzeuger.setzen“ …)
  name: string; // Anzeigename im Zeiger und in der Schrittleiste
  beschreibung?: string; // Katalogtext (Tempo Lernen)
  erklaerung?: string; // „Fase 1 mm · 20 Kanten“
  punkte?: Vec3[];
  hervor?: LiveLeuchten;
  tippt?: boolean; // danach folgen Zahlen (reserviert Zeit im Budget)
  ohneWerkzeug?: boolean; // kein Knopf im Katalog (Objekt ändern, Erzeuger setzen): nur Picks und Leuchten
}
export interface LiveFeld {
  id: string;
  name?: string;
}
export interface LiveKontext {
  // E2: Werkzeug (Knopf oder Suche), Picks, Leuchten; wartet ehrlich auf das Vorspiel (Budget nach Tempo)
  vorspiel(plan: LiveVorspielPlan): Promise<void>;
  // E2: Zahlen erscheinen Zeichen für Zeichen in den Feldern (höchstens 2), erst dann gehen sie an den Befehl
  tippen(felder: readonly LiveFeld[], werte: readonly string[]): Promise<void>;
  // Stapel: Schritt i von n beginnt (Budget je Schritt, Haltepunkt für Pause, Notiz des Schritts); name = Name des Stapels
  // (ein Rezept heißt in der Leiste wie sein Verlaufsschritt)
  schritt(info: { text: string; index: number; von: number; notiz?: string; name?: string }): Promise<void>;
  // E4: hier darf Louis den Aufruf anhalten (Pause/Auto-Pause); wirft pausiert/gestoppt
  haltepunkt(): Promise<void>;
  // Interne Probe (z. B. rezept.beenden spielt zur Probe ab, alles wird zurückgesetzt): ihre Schritte erscheinen nicht in
  // der Leiste und zählen nicht – ohne Vorspiel (f bekommt keinen LiveKontext)
  still<T>(f: () => Promise<T>): Promise<T>;
}
export interface LiveAufrufHaken {
  kx: FernKontext;
  // Ergebnis durchreichen (ergänzt „Louis hat …“) bzw. Fehler vermerken; fehler gibt zurück, was geworfen wird (mit
  // „Louis hat …“ in den Daten, ein Stopp als `gestoppt`)
  ende(ergebnis: unknown): unknown;
  fehler(e: unknown): unknown;
  // Der Aufnahme-Haken (Rezept) hat die Params ersetzt (${…} ausgewertet): Notiz der Leiste neu lesen
  paramsErsetzt?(params: unknown): void;
}
export interface LiveHaken {
  // E4: vor jedem ändernden Aufruf (vor der Schlange): Stopp → gestoppt, Pause → warten (höchstens 30 s, dann pausiert).
  // Gibt zurück, was Louis währenddessen getan hat.
  freigabe(kx: FernKontext, methode: string): Promise<string[]>;
  beginnen(kx: FernKontext, methode: string, params: unknown, hinweise: string[]): LiveAufrufHaken;
  // Hält Louis gerade an? Ein Aufruf, der in der Schlange stand, als er Pause drückte, wartet dann noch einmal an der Freigabe
  pausiert(): boolean;
}
let liveHaken: LiveHaken | null = null;
export const liveHakenSetzen = (h: LiveHaken | null): void => void (liveHaken = h);
// Von der Freigabe ausgenommen (Aufräumen nach einem Stopp, Prüfbild ohne Wirkung); live.* sind nicht ändernd.
// ansicht.bild läuft im Hauptprozess – in der Oberfläche kommt es als _intern.bild an.
export const LIVE_AUSNAHMEN: ReadonlySet<string> = new Set(["befehl.abbrechen", "ansicht.bild", "_intern.bild"]);
// Nur mit diesen Params ausgenommen: Aufräumen, das Louis' Arbeit nicht anrührt – verlauf.zuruecksetzen ohne auchNutzer
// (zuruecksetzenErlaubt hält Louis' Schritte), rezept.beenden {verwerfen: true} (löst nur die Marke, die Szene bleibt).
// Mit auchNutzer bzw. ergebnis ändert es seine Szene und hält Pause und Stopp ein.
export const LIVE_AUSNAHMEN_WENN: Readonly<Record<string, (params: unknown) => boolean>> = {
  "verlauf.zuruecksetzen": (p) => (p as { auchNutzer?: unknown } | null)?.auchNutzer !== true,
  "rezept.beenden": (p) => (p as { verwerfen?: unknown } | null)?.verwerfen === true,
};
const liveAusgenommen = (methode: string, params: unknown) => LIVE_AUSNAHMEN.has(methode) || !!LIVE_AUSNAHMEN_WENN[methode]?.(params);
// Ändernde Methoden des Hauptprozesses, deren Oberflächen-Teil nicht ändernd angemeldet ist (die Daten holen, dann
// schreibt der Hauptprozess die Datei): auch sie halten Pause und Stopp ein – nur die Freigabe, keine Schlange.
// _intern.beendenFreigabe: app.beenden (Hauptprozess) fragt vor dem Beenden – sonst hebe ein Neustart den Stopp auf.
export const LIVE_NUR_FREIGABE: ReadonlySet<string> = new Set(["_intern.projektDaten", "_intern.exportDaten", "_intern.beendenFreigabe"]);

interface Eintrag {
  aendert: boolean; // unter der Sperre
  pruefen: boolean; // öffentliche Methode: Params mit PARAMS prüfen
  f: (params: unknown, kx: FernKontext) => unknown;
}
const tabelle = new Map<string, Eintrag>();

function anmelden(name: string, e: Eintrag) {
  if (tabelle.has(name)) throw new Error(`Fern-Methode doppelt angemeldet: ${name}`);
  tabelle.set(name, e);
}

// Öffentliche Methode aus METHODEN: Params kommen geprüft an, gesperrt wird nach METHODEN[m].aendert
export function methodeAnmelden<M extends Methode>(m: M, f: (p: Params<M>, kx: FernKontext) => Ergebnis<M> | Promise<Ergebnis<M>>): void {
  anmelden(m, { aendert: METHODEN[m].aendert, pruefen: true, f: f as Eintrag["f"] });
}

// Kleber ⇄ Oberfläche (_intern.*): der Aufbau der Params ist intern, die Methode prüft selbst (meist die
// eingebetteten Params der Hauptprozess-Methode mit paramsGeprueft)
export function internAnmelden<M extends InterneMethode>(m: M, aendert: boolean, f: (p: unknown, kx: FernKontext) => Promise<InterneMethoden[M]["ergebnis"]>): void {
  anmelden(m, { aendert, pruefen: false, f });
}

export const angemeldet = (m: string) => tabelle.has(m);

// Vor- und Nachbearbeitung je Methode (F12): Namen auflösen und kurze Ausgabe bauen für Methoden, die andere Module
// anmelden (erzeuger.setzen in erzeuger/ablauf.ts, _intern.dateiImport in werkzeuge/datei.ts) – so bleibt deren
// Code, wie er ist. vor: läuft nach der Params-Prüfung (unter der Sperre), nach: mit dem Ergebnis und den Params,
// um: um Ausführung samt nach herum (B: Probelauf – erst rechnen und berichten, dann zurücksetzen).
type Vor = (params: never, kx: FernKontext) => unknown;
type Nach = (ergebnis: never, params: never, kx: FernKontext) => unknown;
type Um = (lauf: () => Promise<unknown>, params: never, kx: FernKontext) => Promise<unknown>;
const bearbeitung = new Map<string, { vor?: Vor; nach?: Nach; um?: Um }>();
export function bearbeitungAnmelden(m: Methode | InterneMethode, b: { vor?: Vor; nach?: Nach; um?: Um }): void {
  if (bearbeitung.has(m)) throw new Error(`Fern-Bearbeitung doppelt angemeldet: ${m}`);
  bearbeitung.set(m, b);
}
export const methodenNamen = () => [...tabelle.keys()];

// Haken um jeden Aufruf (F12 F2: die Aufnahme eines Rezepts zeichnet die ändernden Aufrufe eines Clients auf). vor läuft
// nach der Params-Prüfung und der Sperre, vor allem Übrigen, und darf die Params ersetzen oder mit Fehler ablehnen; nach
// läuft mit dem Ergebnis, wenn der Aufruf gelang. Nur einer, nie in Tests der Methoden selbst gesetzt.
export interface AufrufHaken {
  vor?: (methode: string, params: unknown, kx: FernKontext) => unknown | Promise<unknown>;
  nach?: (methode: string, params: unknown, ergebnis: unknown, kx: FernKontext) => void | Promise<void>;
}
let aufrufHaken: AufrufHaken | null = null;
export const aufrufHakenSetzen = (h: AufrufHaken | null): void => void (aufrufHaken = h);

// Params einer Methode prüfen (wirft „params“ mit den Problemen wie FehlerDaten.params)
export function paramsGeprueft<M extends Methode>(m: M, roh: unknown): Params<M> {
  const r = paramsPruefen(m, roh);
  if (r.ok) return r.params;
  const kurz = r.probleme.slice(0, 5).map((p) => (p.pfad ? `${p.pfad}: ${p.text}` : p.text));
  throw new FernFehler("params", `Parameter für ${m} passen nicht – ${kurz.join("; ")}${r.probleme.length > 5 ? " …" : ""}`, { probleme: r.probleme });
}

// ── Anzeige ──────────────────────────────────────────────────────────────────────────────────────────────

// Anzeigename eines Clients (F12 §A4): hallo.client ist „formwerk-mcp/<clientInfo.name>“ bzw. „formwerk-cli“ – Louis
// sieht „Claude“, „Codex“ oder „Terminal“. Die Leiste (Abschnitt E) zeigt damit Name und Farbe je Client.
export function clientAnzeige(name: string): string {
  const n = name.toLowerCase();
  if (n.startsWith("formwerk-mcp/")) {
    const c = n.slice("formwerk-mcp/".length);
    if (c.includes("claude")) return "Claude";
    if (c.includes("codex")) return "Codex";
    return name.slice("formwerk-mcp/".length) || "MCP";
  }
  if (n === "formwerk-cli") return "Terminal";
  return name;
}

// Die Verlaufsleiste (F14) ist gesperrt, solange die Fernsteuerung einen Befehl bedient oder ein Client etwas ändert –
// auch die Schrittleiste des Live-Modus („bis hier zurück“) hält sich daran
export const fernGesperrt = (): boolean => aktiv.peek()?.quelle === "fern" || fernBelegt.peek() !== null;

// Welcher Client gerade etwas ändert (null: keiner) – für die Anzeige „ferngesteuert“
export const fernBelegt = signal<{ client: string; methode: string } | null>(null);
// Verbundene Clients (meldet der Kleber)
export const fernClients = signal<{ id: number; name: string }[]>([]);
// Ein offener Fernbefehl (offenLassen) – setzen die Fern-Befehle; `bis` = Ende der Frist (Date.now())
export const fernOffen = signal<{ befehl: string; client: string; bis: number } | null>(null);
// Wer den laufenden Befehl fernsteuert – vom Start bis zum Ende, auch während er offen wartet (Befehlsleiste:
// „ferngesteuert von …“). Setzen die Fern-Befehle (methoden-befehl.ts).
export const fernSteuert = signal<{ befehl: string; client: string } | null>(null);
export function fernOffenBild(): FernOffenBild | null {
  const o = fernOffen.peek();
  return o && { befehl: o.befehl, client: o.client, restMs: Math.max(0, o.bis - Date.now()) };
}

// ── Sperre ───────────────────────────────────────────────────────────────────────────────────────────────

let gesperrt = false;
const wartende: (() => void)[] = [];

const abbruchAus = (s: AbortSignal) => (s.reason instanceof Abbruch ? s.reason : new Abbruch(typeof s.reason === "string" ? s.reason : "client"));

async function sperren(signal: AbortSignal): Promise<() => void> {
  if (signal.aborted) throw abbruchAus(signal);
  if (gesperrt) {
    await new Promise<void>((erfuellen, verwerfen) => {
      const dran = () => {
        signal.removeEventListener("abort", ab);
        erfuellen();
      };
      const ab = () => {
        const i = wartende.indexOf(dran);
        if (i >= 0) wartende.splice(i, 1);
        verwerfen(abbruchAus(signal));
      };
      wartende.push(dran);
      signal.addEventListener("abort", ab, { once: true });
    });
  }
  gesperrt = true; // beim Weiterreichen bleibt sie gesetzt
  let frei = false;
  return () => {
    if (frei) return;
    frei = true;
    const naechster = wartende.shift();
    if (naechster) naechster();
    else gesperrt = false;
  };
}

// ── Fortschritt (F12 B5) ─────────────────────────────────────────────────────────────────────────────────

type Fortschritt = NonNullable<FernKontext["fortschritt"]>;

// Monoton je Aufruf: ein Anteil unter dem bisherigen zählt als der bisherige; gleiche Meldungen fallen weg
export function fortschrittMonoton(f: Fortschritt): Fortschritt {
  let bisher = 0;
  let letzte = "";
  return (anteil, text) => {
    const a = anteil === undefined || !Number.isFinite(anteil) ? undefined : Math.min(1, Math.max(bisher, anteil));
    const schluessel = `${a ?? ""}|${text}`;
    if (schluessel === letzte) return;
    letzte = schluessel;
    if (a !== undefined) bisher = a;
    try {
      f(a, text);
    } catch {
      /* Fortschritt darf nie einen Aufruf stören */
    }
  };
}

// Während ein ändernder Aufruf läuft, gehen die Info-Meldungen der App (Import „Körper 3 von 8 …“, Befehle) als
// Fortschrittstext mit – ohne dass die Module davon wissen
function meldungenAlsFortschritt(f: Fortschritt): () => void {
  let erst = true;
  return meldung.subscribe((m) => {
    if (erst) return void (erst = false);
    if (m?.art === "info") f(undefined, m.text);
  });
}

// ── Ausführen ────────────────────────────────────────────────────────────────────────────────────────────

export async function ausfuehren(methode: string, roh: unknown, kxRoh: FernKontext): Promise<unknown> {
  const e = tabelle.get(methode);
  if (!e) throw new FernFehler("methode_unbekannt", `„${methode}“ ist in dieser Oberfläche nicht eingerichtet`);
  let kx: FernKontext = { ...kxRoh, eingang: kxRoh.eingang ?? Date.now(), ...(kxRoh.fortschritt && { fortschritt: fortschrittMonoton(kxRoh.fortschritt) }) };
  const geprueft = e.pruefen ? paramsGeprueft(methode as Methode, roh) : roh;
  const b = bearbeitung.get(methode);
  let la: LiveAufrufHaken | null = null;
  const lauf = async (k: FernKontext) => {
    const eigene = aufrufHaken?.vor ? ((await aufrufHaken.vor(methode, geprueft, k)) ?? geprueft) : geprueft;
    if (eigene !== geprueft) la?.paramsErsetzt?.(eigene);
    const params = b?.vor ? await b.vor(eigene as never, k) : eigene;
    const kern = async () => {
      const r = await e.f(params, k);
      const aus = b?.nach ? await b.nach(r as never, params as never, k) : r;
      if (aufrufHaken?.nach) await aufrufHaken.nach(methode, params, aus, k);
      return aus;
    };
    return b?.um ? b.um(kern, params as never, k) : kern();
  };
  if (!e.aendert) {
    if (kx.signal.aborted) throw abbruchAus(kx.signal);
    if (liveHaken && LIVE_NUR_FREIGABE.has(methode)) await liveHaken.freigabe(kx, methode); // projekt.speichern, export.datei
    return lauf(kx);
  }
  // F12 E4: Louis kann Claude anhalten (Pause) oder stoppen – vor der Schlange, damit Louis währenddessen frei arbeitet
  const haken = liveHaken && !liveAusgenommen(methode, geprueft) ? liveHaken : null;
  const hinweise = haken ? await haken.freigabe(kx, methode) : [];
  let frei = await sperren(kx.signal);
  // Louis drückte Pause, während der Aufruf in der Schlange stand: Sperre abgeben (er arbeitet frei) und noch einmal warten
  while (haken?.pausiert()) {
    frei();
    hinweise.push(...(await haken.freigabe(kx, methode)));
    frei = await sperren(kx.signal);
  }
  fernBelegt.value = { client: kx.client.name, methode };
  const aus = kx.fortschritt ? meldungenAlsFortschritt(kx.fortschritt) : null;
  try {
    if (haken) {
      la = haken.beginnen(kx, methode, geprueft, hinweise);
      kx = la.kx;
    }
    const r = await lauf(kx);
    return la ? la.ende(r) : r;
  } catch (f) {
    throw la ? la.fehler(f) : f;
  } finally {
    aus?.();
    fernBelegt.value = null;
    frei();
  }
}

// Ausnahme → Fehler für den Kleber. Abbruch (unser Signal, der Rahmen, eine abgebrochene Kern-Anfrage) wird
// „abgebrochen“ mit dem Grund; Kern-Fehler „kern_fehler“ mit dem Kern-Code; alles Unerwartete „intern“.
export function fehlerBild(e: unknown, signal?: AbortSignal): { kuerzel: FernFehlerCode; text: string; daten?: Record<string, unknown> } {
  if (e instanceof FernFehler) return { kuerzel: e.kuerzel, text: e.message, ...(e.daten && { daten: e.daten }) };
  const code = (e as { code?: unknown } | null)?.code;
  if (e instanceof Abbruch || (signal?.aborted && (e === signal.reason || (e as { name?: unknown } | null)?.name === "AbortError" || code === "abgebrochen"))) {
    const durch = e instanceof Abbruch ? e.grund : signal ? abbruchAus(signal).grund : "client";
    return { kuerzel: "abgebrochen", text: "Aufruf abgebrochen", daten: { durch } };
  }
  if (e instanceof KernFehler) {
    if (e.code === "abgebrochen") return { kuerzel: "abgebrochen", text: e.message, daten: { durch: "client" } };
    return { kuerzel: "kern_fehler", text: e.message, daten: { kernCode: e.code } };
  }
  // Objekt-Sperre (szene/sperre.ts): ein Schritt wollte Gesperrtes löschen oder bewegen – nichts geändert
  if (e instanceof GesperrtFehler) return { kuerzel: "verboten", text: e.message, daten: { stattdessen: SPERRE_STATTDESSEN, gesperrt: [...e.namen] } };
  const text = e instanceof Error ? e.message : String(e);
  return { kuerzel: "intern", text: `Interner Fehler: ${text}` };
}
