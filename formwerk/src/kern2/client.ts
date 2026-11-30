import { KernFehler, type Abbruch, type Anfrage, type AnfrageOptionen, type Anfragen, type Antwort, type Art, type Ergebnisse, type Handle, type KernV2 } from "./protokoll.ts";
import { ERGEBNIS_HANDLES, handlesIn, istHandle, type Uebersetzt, Umschreibung } from "./umschreiben.ts";
import { kompakt, Vorrat, VORRAT_GRENZE, type VorratEintrag } from "./vorrat.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

/** Kleinster gemeinsamer Nenner von DOM-MessagePort und Worker. */
export interface KernEndpunkt {
  postMessage(nachricht: Anfrage | Abbruch): void;
  onmessage: ((ev: MessageEvent<Antwort>) => void) | null;
  onmessageerror?: ((ev: MessageEvent) => void) | null;
  start?(): void;
  close?(): void;
  terminate?(): void;
}

// ── K6: Speicher-Neustart des WASM-Workers mit Handle-Erhalt (Wiederherstellungsvertrag) ──────────────
// Der WASM-Heap wächst nur (bis 0.8 verlor OpenCascade je Boolean ~180 KB, je BRepCheck ~275 KB – behoben mit
// Clear() bzw. dem Leeren der BRepCheck-Karte vor dem Löschen, wasmkern.ts; Spitzen bleiben trotzdem). Ab der Schwelle startet
// PortKern zwischen zwei Befehlen einen frischen Worker: Erkennungszeichen ist das `aufraeumen {lebend}` der Oberfläche
// (das schickt sie nur ohne laufenden Befehl und ohne offene Anfrage, zustand.ts) – mit genau dieser lebenden Menge.
// Je Handle: schreiben im alten Worker → lesen unter derselben Nummer im neuen → dort wieder schreiben und vergleichen
// (BREP Wort für Wort gleich bis auf Rundung 1e-12, Tag-Listen gleich – das schließt Volumen und Tag-Anzahl ein,
// ohne info/BRepCheck, die im neuen Heap je Shape ~275 KB liegen ließen).
// Danach setzt der neue Worker die Zähler des alten fort (`zaehler`), erst dann wird umgeschaltet. Anfragen warten
// solange in einer Warteschlange; der alte Worker wird abgekoppelt und beendet, späte Antworten von ihm gibt es nicht.
// Scheitert etwas, bleibt der alte Worker, und onSpeicherKnapp meldet K6_MELDUNG. Legt der neue Kern nicht unter der
// Wunschnummer ab (fwkern ignoriert lesen.handle), übersetzt PortKern über eine Umschreibtabelle (umschreiben.ts).
// Schwelle gesenkt (Kern-Neustart häufiger): neben der festen Grenze zählt der Zuwachs seit dem
// Start bzw. dem letzten Neustart. Gemessen wird `wasmMemory.buffer.byteLength` – der wächst in Sprüngen (Emscripten:
// +20 %, gemessen 100 → 127 → 163 MB; vor dem Leck-Fix je Eurorack-Panel 8 TE ≈ 2,3 MB, erster Sprung nach ~22 Bauten,
// seitdem 60 Bauten ohne Sprung). Mit K6_ZUWACHS unter einem Sprung folgt auf jeden Sprung beim nächsten `aufraeumen` ein Neustart: der
// Heap bleibt beim Start-Heap plus höchstens einem Sprung, 20 Neubauten wachsen nicht über +10 MB
// (scripts/k6-test.ts). Bringt ein Neustart weniger als den Zuwachs zurück (die lebende Menge selbst ist so groß), wartet der
// nächste auf das Wachstum um den halben Heap – Neustarts kosten ~1 s plus die lebende Menge.
export const K6_SCHWELLE = 2 ** 30; // 1 GiB – weit unter der 4-GB-Grenze von wasm32: Platz für schreiben im alten Heap
export const K6_ZUWACHS = 8 * 2 ** 20; // Zuwachs seit Start/Neustart, ab dem der Neustart fällig ist
export const K6_NACHSCHLAG = 256 * 2 ** 20; // nach einem Fehlschlag erst wieder ab Heap + Nachschlag versuchen
export const K6_MELDUNG = tr("Speicher knapp – speichern und neu starten");
const K6_FENSTER = 16; // höchstens so viele Handles zugleich zwischen „geschrieben“ und „geprüft“ (Speicher im UI-Faden)
const K6_START_MS = 30000; // so lange darf der neue Worker zum Laden von OpenCascade brauchen
const K6_ANFRAGE_MS = 120000; // je Anfrage an den neuen Worker: schweigt er länger, scheitert der Wechsel (statt ewig zu warten)

export interface NeustartOptionen {
  erzeugen(): KernEndpunkt; // neuer Worker (gleiche Art wie der erste)
  schwelle?: number; // Heap in Bytes, ab dem der Neustart fällig ist (Standard K6_SCHWELLE)
  zuwachs?: number; // Zuwachs in Bytes über den Heap nach Start/Neustart, ab dem er fällig ist (Standard K6_ZUWACHS)
  automatisch?: boolean; // nach `aufraeumen` zwischen Befehlen (Standard: ja); sonst nur über neustarten()
}

// ── Ausfall des WASM-Workers ─────────────────────────────────────────────────────────────────
// K6 ersetzt den Worker geplant, solange der alte lebt. Stirbt er (Trap in OpenCascade, Speicher voll, error/close/
// messageerror am Endpunkt, Antwort kern_abgestuerzt), ist er nicht mehr zu befragen: die lebenden Shapes kommen aus dem
// Vorrat im UI-Faden (vorrat.ts). Nach jeder Anfrage, die Handles erzeugt, zieht PortKern sie als brep-bin ab – vor dem
// Aufrufer, also vor jeder Anfrage, die auf dem Ergebnis aufbaut; freigeben und aufraeumen nehmen sie wieder heraus.
// Ablauf nach einem Ausfall (Zustand „neustart“): die laufende Anfrage und alles, was der tote Worker noch vor sich hatte,
// endet mit kern_abgestuerzt und wird nie wiederholt (es könnte den Absturz auslösen); neue Anfragen warten. Ein frischer
// Worker (neustart.erzeugen, Selbsttest im Worker) liest den Vorrat mit den K6-Bausteinen unter denselben Nummern
// (aufsteigend, lesen {handle}) und setzt die Zähler hinter jede je gesehene Nummer fort – erst dann wird umgeschaltet.
// Was nicht wiederherstellbar ist (Abzug noch unterwegs, über der Grenze, vom neuen Kern abgelehnt, Absturz beim Lesen –
// dann fällt dieses Shape heraus wie die Quarantäne des nativen Hosts), steht in `verloren` von onWiederhergestellt.
// Startgrenze wie kernprozess.cjs: stirbt ein Worker vor „bereit“ oder in den ersten AUSFALL_STABIL_MS, zählt das als
// Fehlstart; nach AUSFALL_STARTGRENZE in Folge wird nichts mehr von selbst versucht („ausgefallen“, jede Anfrage endet
// sofort mit kern_abgestuerzt) – bis vonHandNeuStarten(). Startfrist: jeder neue Worker – der erste (kern2/start.ts) wie
// jeder Ersatz – muss binnen startMs antworten (Laden von OpenCascade, Selbsttest), sonst ist das ein Fehlstart (beenden,
// Ersatz bzw. Startgrenze). Den ersten fragt PortKern dafür selbst (Startprobe), der Ersatz antwortet auf sein status.
// Fertig gestartet ist der Kern mit startbereit(): Startprobe bestanden oder Ersatz bereit, sonst ein klarer Fehler –
// kern2/start.ts wartet darauf und auf keine eigene Anfrage (die hätte keine Frist).
// Grenze: Formwerk tötet nie von selbst einen rechnenden Worker. Ein Worker, der danach still stirbt (im Renderer meldet
// ein beendeter Worker kein close und ein vom System getöteter nicht sicher error) oder hängt, ist von einer langen
// Rechnung nicht zu unterscheiden – er bleibt „bereit“, seine Anfragen warten. Dafür nennt laufendSeit der Oberfläche den
// Beginn der ältesten offenen Anfrage, und der Ausweg ist vonHandNeuStarten() über die Oberfläche.
export const AUSFALL_STARTGRENZE = 3;
export const AUSFALL_STABIL_MS = 10_000;
// Texte für die Oberfläche ohne Fachwörter (src/befehle/woerter.ts: „Kern“ heißt für Anfänger einfach Formwerk)
export const VORRAT_MELDUNG = tr("Die Absturz-Sicherung ist voll – neue Teile kämen nach einem Absturz nicht zurück. Bitte speichern.");
export const AUSGEFALLEN_TEXT = tr("Die Berechnung ist ausgefallen und startet nicht mehr von selbst – bitte von Hand neu starten.");
export interface AusfallOptionen {
  grenze?: number; // Speichergrenze des Vorrats in Bytes (Standard VORRAT_GRENZE)
  startgrenze?: number; // Fehlstarts in Folge bis „ausgefallen“ (Standard AUSFALL_STARTGRENZE)
  stabilMs?: number; // so lange muss ein Worker gelaufen sein, damit sein Tod nicht als Fehlstart zählt
  pauseMs?: number; // Pause vor dem n-ten Versuch: pauseMs · 2^(n−1), höchstens 10 s (Standard 100 wie kernprozess.cjs)
  startMs?: number; // Startfrist jedes neuen Workers bis zur ersten Antwort (Standard K6_START_MS wie beim K6-Neuling)
}
export type KernZustand = "bereit" | "neustart" | "ausgefallen";
export interface AusfallEreignis {
  grund: string; // Text des Absturzes bzw. des gescheiterten Versuchs
  fehlstarts: number;
  zustand: KernZustand; // danach: „neustart“ (Ersatz läuft an) oder „ausgefallen“ (Startgrenze erreicht)
}
export interface WiederherstellungsBericht {
  ok: boolean;
  handles: number; // im neuen Worker unter denselben Nummern
  verloren: Handle[]; // lebten, sind aber nicht wiederherstellbar – nie still (siehe oben)
  umschreibung: boolean; // Rückfall: Tabelle extern → intern statt gleicher Nummern
  versuche: number;
  ms: number;
  heapNachher?: number;
  fehler?: string;
}

export interface PortKernOptionen {
  neustart?: NeustartOptionen; // nur der WASM-Worker; der native Host hat sein Journal
  ausfall?: AusfallOptionen; // nur mit `neustart` (der Ersatz kommt aus neustart.erzeugen)
}
export interface NeustartBericht {
  ok: boolean;
  handles: number; // wiederhergestellt
  umschreibung: boolean; // Rückfall: Tabelle extern → intern statt gleicher Nummern
  heapVorher?: number;
  heapNachher?: number;
  ms: number;
  fehler?: string;
}

// Wer fragt: ohne Angabe PortKern selbst (K6, Wiederherstellung); `intern` ein Abzug des Vorrats (zählt nicht in
// `offen` und nicht als „sonst nichts unterwegs“); `seit` die Oberfläche – wann sie fragte (laufendSeit).
// `ausgefuehrt`: sobald der Kern ok meldet, auch wenn der Aufrufer inzwischen abbrach (der Kern hat es dann getan)
interface Absender {
  intern?: boolean;
  seit?: number;
  ausgefuehrt?: () => void;
}
interface Offen extends Absender {
  endpunkt: KernEndpunkt;
  resolve(r: Ergebnisse[Art]): void;
  reject(e: KernFehler): void;
  aufraeumen(): void;
  signal?: AbortSignal;
  fortschritt?: (anteil: number) => void;
}
type Versuch = { ok: true; handles: number; umschreibung: boolean; heap?: number } | { ok: false; fehler: string };
interface Wartend {
  art: Art;
  daten: Anfragen[Art];
  optionen: AnfrageOptionen;
  seit: number; // wann die Oberfläche fragte – gilt weiter, wenn die Anfrage aus der Warteschlange hinausgeht
  resolve(r: Ergebnisse[Art]): void;
  reject(e: unknown): void;
  abbruch(): void;
}
const abgestuerzt = () => new KernFehler({ code: "kern_abgestuerzt", text: tr("Der Rechenkern wurde unterbrochen.") });
const abgebrochen = () => new KernFehler({ code: "abgebrochen", text: tr("Die Anfrage wurde abgebrochen.") });
const ausgefallenFehler = () => new KernFehler({ code: "kern_abgestuerzt", text: AUSGEFALLEN_TEXT });
const startetNicht = (ms: number) => tr`Die Berechnung startet nicht (keine Antwort nach ${(ms / 1000).toLocaleString(gebiet())} s).`;
const schlafen = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class PortKern implements KernV2 {
  private endpunkt: KernEndpunkt | null = null;
  private naechsteId = 1;
  private anfragen = new Map<number, Offen>();
  onNeustart?: () => void;
  private k6: NeustartOptionen | null;
  private k6Ab: number; // Heap, ab dem der Neustart fällig ist (nach einem Fehlschlag höher)
  private k6Basis?: number; // Heap nach dem Start bzw. dem letzten Neustart
  private wechsel: Promise<NeustartBericht> | null = null;
  private warteschlange: Wartend[] = [];
  private unterwegs = new Set<Promise<Handle[]>>(); // je gesendeter Anfrage: die neuen Handles ihres Ergebnisses
  private umschreibung: Umschreibung | null = null;
  private neuling: KernEndpunkt | null = null; // der neue Worker, solange K6 läuft
  private heapStand?: number;
  /** K6 gescheitert (alter Worker läuft weiter) oder Heap auch nach dem Neustart zu groß – die Oberfläche zeigt den Text. */
  onSpeicherKnapp?: (text: string) => void;
  /** K6 beginnt: Vorschauen abbrechen, Teil-Cache leeren. Zurückgegebene Handles werden nicht gerettet – nur
   *  solche, die nach der Eigentumsregel freigegeben werden dürften (Cache-Zähler 0, weder Szene noch Verlauf). */
  vorNeustart?: () => Iterable<Handle> | void;
  /** Nach jedem K6-Versuch (Diagnose, Tests). */
  nachNeustart?: (b: NeustartBericht) => void;
  // Nur mit `ausfall`
  private ausfallOpt: Required<AusfallOptionen> | null = null;
  private vorrat: Vorrat | null = null;
  private erholung: Promise<WiederherstellungsBericht> | null = null;
  private fehlstarts = 0;
  private bereitSeit: number | null = null; // seit wann der aktive Worker antwortet (performance.now)
  private gesperrt = false; // „ausgefallen“: kein Ersatz von selbst (Startgrenze oder ausgefallen() von außen)
  private interne = 0; // offene Abzüge des Vorrats
  private gemeldet: KernZustand = "bereit";
  private verlorenOffen = new Set<Handle>(); // verloren, aber noch in keinem gelungenen Bericht gemeldet
  private bereit: Promise<void> | null = null; // Startprobe samt Ersatz (startbereit)
  private letzterGrund: string | null = null; // Grund des letzten Ausfalls (für startbereit, falls kein Ersatz kommt)
  /** Jeder Wechsel von zustand (Band der Oberfläche). */
  onZustand?: (z: KernZustand) => void;
  /** Der Worker starb bzw. ein Ersatz scheiterte – mit Grund und ob es weitergeht („neustart“) oder nicht. */
  onAusfall?: (e: AusfallEreignis) => void;
  /** Ein Ersatz rechnet: Handles unter denselben Nummern, `verloren` nennt, was nicht zurückkam. */
  onWiederhergestellt?: (b: WiederherstellungsBericht) => void;
  /** Der Vorrat erreicht seine Speichergrenze (einmal je Überlauf): neue Shapes kämen nach einem Absturz nicht zurück. */
  onVorratVoll?: (text: string) => void;

  get offen() { return this.anfragen.size - this.interne + this.warteschlange.length; }
  /** Letzte Heap-Größe des Kerns in Bytes (jede Antwort des WASM-Workers bringt sie mit). */
  get heap() { return this.heapStand; }
  get neustartFaellig() { return this.k6 !== null && this.heapStand !== undefined && this.heapStand >= this.k6Ab; }
  get laufenderNeustart() { return this.wechsel; }
  /** Bereit, Ersatz läuft an (Anfragen warten) oder ausgefallen (Anfragen scheitern sofort). */
  get zustand(): KernZustand {
    if (this.erholung) return "neustart";
    return this.endpunkt ? "bereit" : "ausgefallen";
  }
  get laufendeWiederherstellung() { return this.erholung; }
  /**
   * Seit wann (performance.now) die älteste Anfrage der Oberfläche auf ihre Antwort wartet – gesendet oder in der
   * Warteschlange (während K6 oder einer Wiederherstellung); null, wenn keine offen ist. Eine abgebrochene zählt, bis
   * der Kern antwortet (bis dahin wartet auch der Aufrufer). Abzüge des Vorrats, die Startprobe und die Schritte von K6
   * und Wiederherstellung zählen nicht. Für jeden Kern hinter PortKern (WASM wie nativ). Die Oberfläche zeigt damit, wie
   * lange eine Rechnung schon läuft, und bietet nach einer Weile den Neustart von Hand an – einen Hänger oder stillen Tod
   * erkennt PortKern nicht selbst (siehe oben).
   * Die Warteschlange zählt mit: sie füllt sich nur während K6 und Wiederherstellung, und K6 fragt den alten Worker ohne
   * Frist (status, schreiben) – stirbt er dabei still, wartet jede Anfrage der Oberfläche dort, und ohne sie bliebe
   * laufendSeit null, der Ausweg also unsichtbar.
   */
  get laufendSeit(): number | null {
    let seit: number | null = null;
    for (const p of this.anfragen.values()) if (p.seit !== undefined && (seit === null || p.seit < seit)) seit = p.seit;
    for (const w of this.warteschlange) if (seit === null || w.seit < seit) seit = w.seit;
    return seit;
  }
  /** Stand des Vorrats (Diagnose, Messung); null ohne `ausfall`. */
  get vorratStand(): { handles: number; bytes: number; grenze: number; ohneDaten: Handle[]; unterwegs: number; voll: boolean } | null {
    const v = this.vorrat;
    return v && { handles: v.handles, bytes: v.bytes, grenze: v.grenze, ohneDaten: v.ohneDaten(), unterwegs: v.anzahlOhne("unterwegs"), voll: v.voll };
  }

  constructor(endpunkt: KernEndpunkt, optionen: PortKernOptionen = {}) {
    this.k6 = optionen.neustart ?? null;
    this.k6Ab = optionen.neustart?.schwelle ?? K6_SCHWELLE;
    if (optionen.ausfall) {
      if (!this.k6) throw new Error(tr("PortKern: `ausfall` braucht `neustart` – der Ersatz-Worker kommt aus neustart.erzeugen"));
      const a = optionen.ausfall;
      this.ausfallOpt = {
        grenze: a.grenze ?? VORRAT_GRENZE, startgrenze: a.startgrenze ?? AUSFALL_STARTGRENZE, stabilMs: a.stabilMs ?? AUSFALL_STABIL_MS, pauseMs: a.pauseMs ?? 100,
        startMs: a.startMs ?? K6_START_MS,
      };
      this.vorrat = new Vorrat(this.ausfallOpt.grenze);
    }
    this.verbinden(endpunkt);
  }

  /** Der Client bleibt beim Host-Neustart dieselbe Instanz. Keine Anfrage wird wiederholt. */
  verbinden(endpunkt: KernEndpunkt, neustart = false) {
    if (this.endpunkt) this.ausgefallen();
    this.endpunkt = endpunkt;
    this.gesperrt = false;
    this.umschreibung = null; // ein neuer Host bringt seine Nummern selbst mit (Journal)
    this.anschliessen(endpunkt);
    if (this.vorrat) this.bereit = this.startprobe(endpunkt);
    this.zustandMelden();
    if (neustart) { try { this.onNeustart?.(); } catch { /* Beobachter */ } }
  }

  /** Von außen: dieser Kern ist weg (nativer Host abgestürzt, Testende). Mit `ausfall` startet danach nichts von selbst. */
  ausgefallen() {
    const alt = this.endpunkt;
    this.endpunkt = null;
    this.bereitSeit = null;
    if (this.vorrat) this.gesperrt = true; // eine laufende Wiederherstellung endet mit dem nächsten Schritt
    if (alt) this.abkoppeln(alt);
    this.abweisen(null); // auch ein laufender K6 endet damit (seine Anfragen scheitern), ebenso ein Ersatz-Versuch
    for (const w of this.warteschlange.splice(0)) {
      w.optionen.signal?.removeEventListener("abort", w.abbruch);
      w.reject(abgestuerzt());
    }
    this.zustandMelden();
  }

  anfrage<A extends Art>(art: A, daten: Anfragen[A], optionen: AnfrageOptionen = {}): Promise<Ergebnisse[A]> {
    return this.stellen(art, daten, optionen, performance.now());
  }

  // Eine Anfrage der Oberfläche; `seit`: wann sie fragte (aus der Warteschlange der ursprüngliche Zeitpunkt)
  private stellen<A extends Art>(art: A, daten: Anfragen[A], optionen: AnfrageOptionen, seit: number): Promise<Ergebnisse[A]> {
    if (optionen.signal?.aborted) return Promise.reject(abgebrochen());
    if (this.wechsel || this.erholung) return this.einreihen(art, daten, optionen, seit);
    if (this.vorrat && !this.endpunkt) return Promise.reject(ausgefallenFehler());
    const allein = this.anfragen.size === this.interne; // Abzüge des Vorrats zählen nicht
    const p = this.ueberTabelle(art, daten, optionen, { seit, ausgefuehrt: this.vorrat ? this.vorratNachAusfuehrung(art, daten) : undefined });
    if (this.vorrat) this.vorratFuehren(art, daten, p);
    const neue = p.then((r) => handlesIn(r, ERGEBNIS_HANDLES[art]), () => [] as Handle[]);
    this.unterwegs.add(neue);
    void neue.then(() => this.unterwegs.delete(neue));
    // Zwischen zwei Befehlen (siehe oben): nur, wenn sonst nichts unterwegs ist
    if (art === "aufraeumen" && allein && this.k6?.automatisch !== false && this.neustartFaellig)
      void this.wechselStarten((daten as Anfragen["aufraeumen"]).lebend, true);
    return p;
  }

  /**
   * K6 von Hand (Tests, Diagnose): `lebend` = alles, was Szene, Verlauf (alle Stände), Merkmal-Basen, Regionen und ein
   * laufender Befehl halten. Was beim Aufruf noch unterwegs ist, rechnet der alte Worker zu Ende; die Handles seiner
   * Ergebnisse leben mit. Läuft schon ein Neustart, kommt dessen Bericht. Ohne K6-Optionen (nativer Host):
   * nicht_unterstuetzt; sonst scheitert das Versprechen nie – ein Fehlschlag steht im Bericht (ok = false).
   */
  neustarten(lebend: Iterable<Handle>): Promise<NeustartBericht> {
    return this.wechselStarten(lebend, false);
  }

  /**
   * „Kern neu starten“ für den WASM-Worker: beendet den jetzigen Worker – was er rechnet oder vor
   * sich hat, endet mit kern_abgestuerzt, auch ein Hänger – und liest den Vorrat in einen frischen. Der Ausweg aus
   * „ausgefallen“; die Startgrenze beginnt neu. Läuft schon eine Wiederherstellung, kommt deren Bericht. Ohne `ausfall`:
   * nicht_unterstuetzt. Das Versprechen scheitert sonst nie – ein Fehlschlag steht im Bericht (ok = false).
   */
  vonHandNeuStarten(): Promise<WiederherstellungsBericht> {
    if (!this.vorrat) return Promise.reject(new KernFehler({ code: "nicht_unterstuetzt", text: tr("Dieser Kern hat keinen Ersatz-Worker (den gibt es nur für den eingebauten WASM-Kern).") }));
    if (this.erholung) return this.erholung;
    this.gesperrt = false;
    this.fehlstarts = 0;
    const alt = this.endpunkt;
    if (alt) {
      this.endpunkt = null;
      this.bereitSeit = null;
      this.abkoppeln(alt);
      this.abweisen(alt);
    }
    return this.erholungBeginnen();
  }

  // `automatisch`: nach `aufraeumen` – ein Fehlschlag unter der festen Schwelle (nur Zuwachs) meldet nicht „Speicher
  // knapp“: der alte Worker hat noch reichlich Platz, der nächste Versuch kommt erst ab Heap + K6_NACHSCHLAG.
  private wechselStarten(lebend: Iterable<Handle>, automatisch: boolean): Promise<NeustartBericht> {
    if (this.wechsel) return this.wechsel;
    if (!this.k6) return Promise.reject(new KernFehler({ code: "nicht_unterstuetzt", text: tr("Dieser Kern hat keinen Speicher-Neustart – den gibt es nur für den WASM-Worker.") }));
    // Während einer Wiederherstellung kein K6 – ohne aktiven Worker scheiterte er ohnehin, und er
    // darf den Ersatz-Versuch nicht stören (beide führen einen Neuling). Nichts wird verändert; der Ersatz ist frisch.
    if (this.erholung)
      return Promise.resolve({ ok: false, handles: 0, umschreibung: false, heapVorher: this.heapStand, heapNachher: this.heapStand, ms: 0, fehler: tr("Die Berechnung startet gerade neu – kein Speicher-Neustart nötig.") });
    const lauf = this.wechseln(this.k6, [...lebend], automatisch).finally(() => {
      this.wechsel = null;
      this.abarbeiten();
    });
    this.wechsel = lauf;
    return lauf;
  }

  // ── Transport ─────────────────────────────────────────────────────────────────────────────────────────────────
  private anschliessen(endpunkt: KernEndpunkt) {
    const ausfall = (ev?: Event) => {
      const text = ev?.type === "error" ? (ev as ErrorEvent).message : undefined;
      this.ausfall(endpunkt, text ? tr`Der Rechenkern ist ausgefallen (${text}).` : undefined);
    };
    endpunkt.onmessage = ({ data: a }) => this.empfangen(endpunkt, a);
    endpunkt.onmessageerror = ausfall;
    // Electron ergänzt an DOM-Ports ein close-Ereignis. Worker melden Fehler am Worker selbst.
    const ereignisse = endpunkt as unknown as EventTarget;
    ereignisse.addEventListener?.("close", ausfall);
    ereignisse.addEventListener?.("error", ausfall);
    endpunkt.start?.();
  }

  // Startfrist des ersten Workers (siehe oben): seine erste Antwort gilt dieser eigenen Anfrage – der Worker arbeitet der
  // Reihe nach, sie kommt also, sobald er geladen ist und den Selbsttest bestand, egal was die Oberfläche danach schickt.
  // Bleibt sie aus, ist das ein Fehlstart wie ein Tod vor „bereit“. Antwortet er (auch mit einem Fehler), gilt keine Frist
  // mehr; kern_abgestuerzt (Selbsttest) wertet empfangen schon als Tod. Das Ergebnis ist startbereit: die bestandene
  // Probe – oder, scheitert sie, der Ersatz, den ihr Scheitern angestoßen hat (bei der Ablehnung läuft er schon an:
  // weggestorben weist erst ab und beginnt die Wiederherstellung, bevor ein Folge-Rückruf läuft).
  private startprobe(e: KernEndpunkt): Promise<void> {
    const ms = this.ausfallOpt!.startMs;
    const uhr = setTimeout(() => { if (e === this.endpunkt) this.ausfall(e, startetNicht(ms)); }, ms);
    const bereit = this.senden(e, "status", {}, {}, { intern: true }).then(
      () => clearTimeout(uhr),
      async (f: unknown) => {
        clearTimeout(uhr);
        const b = await this.erholung;
        if (b?.ok) return;
        const grund = b?.fehler ?? this.letzterGrund; // die Probe selbst sah ggf. nur „unterbrochen“
        throw grund ? new KernFehler({ code: "kern_abgestuerzt", text: grund }) : f;
      },
    );
    bereit.catch(() => { /* wer startbereit nicht abwartet, sieht den Ausfall über onAusfall */ });
    return bereit;
  }

  /**
   * Bereit, sobald der erste Worker die Startprobe beantwortet hat (Laden, Selbsttest – überwacht
   * mit der Startfrist) oder, scheitert sie, sobald ein Ersatz rechnet. Erreicht die Reihe die Startgrenze, scheitert das
   * Versprechen mit dem Grund des letzten Versuchs (kern_abgestuerzt). Danach gibt es keine Anfrage ohne Frist, auf die
   * der Start wartete: stirbt der Worker still nach der Probe, ist der Kern trotzdem da – mit laufendSeit und
   * vonHandNeuStarten() als Ausweg (siehe oben, Grenze). Ohne `ausfall` (keine Startprobe): sofort.
   */
  startbereit(): Promise<void> {
    return this.bereit ?? Promise.resolve();
  }

  private abkoppeln(e: KernEndpunkt) {
    e.onmessage = null;
    e.onmessageerror = null;
    e.close?.();
    e.terminate?.();
  }

  // Ausfall des aktiven Kerns: alles endet – mit `ausfall` übernimmt ein Ersatz (weggestorben). Ein K6-Neuling oder Ersatz
  // (oder ein schon abgekoppelter alter Worker): nur seine Anfragen – und der Neuling ist danach nicht mehr ansprechbar
  // (auch wenn gerade keine Anfrage offen war), der Wechsel bzw. dieser Ersatz-Versuch scheitert.
  private ausfall(endpunkt: KernEndpunkt, grund = tr("Der Rechenkern ist ausgefallen.")) {
    if (endpunkt === this.endpunkt) {
      if (this.vorrat && !this.gesperrt) return this.weggestorben(grund);
      return this.ausgefallen();
    }
    if (endpunkt === this.neuling) this.neuling = null;
    this.abweisen(endpunkt);
  }

  private wegnehmen(id: number): Offen | undefined {
    const p = this.anfragen.get(id);
    if (!p) return undefined;
    this.anfragen.delete(id);
    if (p.intern) this.interne--;
    return p;
  }

  private abweisen(endpunkt: KernEndpunkt | null) {
    for (const [id, p] of this.anfragen) {
      if (endpunkt !== null && p.endpunkt !== endpunkt) continue;
      this.wegnehmen(id);
      p.aufraeumen();
      p.reject(abgestuerzt());
    }
  }

  private empfangen(endpunkt: KernEndpunkt, a: Antwort) {
    const p = this.anfragen.get(a.id);
    if (!p || p.endpunkt !== endpunkt) return;
    if ("fortschritt" in a) {
      if (!p.signal?.aborted) { try { p.fortschritt?.(a.fortschritt); } catch { /* Beobachter */ } }
      return;
    }
    this.wegnehmen(a.id);
    p.aufraeumen();
    if (a.heap !== undefined && endpunkt === this.endpunkt) {
      this.heapStand = a.heap;
      // Erste Heap-Angabe des Workers: Grundlage für den Zuwachs
      if (this.k6 && this.k6Basis === undefined) {
        this.k6Basis = a.heap;
        this.k6Ab = Math.min(this.k6Ab, a.heap + (this.k6.zuwachs ?? K6_ZUWACHS));
      }
    }
    if (this.vorrat && endpunkt === this.endpunkt) {
      if (a.ok && this.bereitSeit === null) this.bereitSeit = performance.now();
      // Zählerstand des Kerns: jeder Tag darunter kann vergeben sein (Tags übersetzt die Umschreibtabelle nie)
      const z = a.ok ? (a.ergebnis as Partial<Ergebnisse["status"]>).zaehler : undefined;
      if (z && typeof z === "object" && typeof z.tag === "number") this.vorrat.tags([z.tag - 1]);
    }
    if (a.ok) p.ausgefuehrt?.(); // vor dem Aufrufer, auch wenn er abbrach
    if (p.signal?.aborted) p.reject(abgebrochen());
    else if (a.ok) p.resolve(a.ergebnis);
    else p.reject(new KernFehler(a.fehler));
    // kern_abgestuerzt aus dem Worker heißt, er rechnet nicht mehr (Trap in OpenCascade, Selbsttest,
    // Laden; wasm.worker.ts) – erst diese Anfrage mit seinem Text abweisen, dann den Worker ersetzen
    if (this.vorrat && !a.ok && a.fehler.code === "kern_abgestuerzt" && (endpunkt === this.endpunkt || endpunkt === this.neuling))
      this.ausfall(endpunkt, a.fehler.text);
  }

  private senden<A extends Art>(endpunkt: KernEndpunkt, art: A, daten: Anfragen[A], optionen: AnfrageOptionen = {}, von: Absender = {}): Promise<Ergebnisse[A]> {
    const { signal, onFortschritt } = optionen;
    if (signal?.aborted) return Promise.reject(abgebrochen());
    // Abgekoppelt (ausgefallen, oder alter Worker nach K6): nie wieder eine Antwort – sofort scheitern statt ewig warten
    if (endpunkt !== this.endpunkt && endpunkt !== this.neuling) return Promise.reject(abgestuerzt());
    const id = this.naechsteId++;
    return new Promise<Ergebnisse[A]>((resolve, reject) => {
      const abbrechen = () => {
        try { endpunkt.postMessage({ id, abbrechen: true }); } catch { this.ausfall(endpunkt); }
      };
      this.anfragen.set(id, {
        endpunkt, resolve: r => resolve(r as Ergebnisse[A]), reject,
        aufraeumen: () => signal?.removeEventListener("abort", abbrechen), signal, fortschritt: onFortschritt,
        ...von,
      });
      if (von.intern) this.interne++;
      signal?.addEventListener("abort", abbrechen, { once: true });
      try { endpunkt.postMessage({ id, art, daten } as Anfrage); }
      catch (e) {
        this.wegnehmen(id)?.aufraeumen();
        reject(new KernFehler({ code: "ungueltige_eingabe", text: tr`Anfrage kann nicht übertragen werden: ${String(e)}` }));
      }
    });
  }

  // Normalfall ohne Tabelle; nach einem K6-Rückfall übersetzt die Umschreibtabelle hin und zurück (die Szene merkt nichts)
  private ueberTabelle<A extends Art>(art: A, daten: Anfragen[A], optionen: AnfrageOptionen, von: Absender = {}): Promise<Ergebnisse[A]> {
    const endpunkt = this.endpunkt;
    if (!endpunkt) return Promise.reject(abgestuerzt());
    const u = this.umschreibung;
    if (!u) return this.senden(endpunkt, art, daten, optionen, von);
    if (art === "zaehler") // Handle-Nummern führt hier die Tabelle; der Kern zählt nur die Tags
      return this.senden(endpunkt, art, daten, optionen, von).then((r) => {
        const h = (daten as Anfragen["zaehler"]).handle;
        if (h !== undefined) u.naechstesExtern = Math.max(u.naechstesExtern, h);
        return { ...(r as Ergebnisse["zaehler"]), handle: u.naechstesExtern } as Ergebnisse[A];
      });
    let t: Uebersetzt<A>;
    try { t = u.anfrage(art, daten); }
    catch (e) { return Promise.reject(e); }
    return this.senden(endpunkt, art, t.daten, optionen, von).then(
      (r) => {
        const aus = u.ergebnis(art, r, t);
        u.nachErfolg(art, daten);
        const s = aus as Partial<Ergebnisse["status"]>;
        if (art === "status" && s.zaehler) return { ...aus, zaehler: { ...s.zaehler, handle: u.naechstesExtern } } as Ergebnisse[A];
        return aus;
      },
      (e) => { throw e instanceof KernFehler ? new KernFehler(u.fehler({ code: e.code, text: e.message, details: e.details }, t)) : e; },
    );
  }

  // ── K6: Warteschlange ───────────────────────────────────────────────────────────────────────────────────────────
  private einreihen<A extends Art>(art: A, daten: Anfragen[A], optionen: AnfrageOptionen, seit: number): Promise<Ergebnisse[A]> {
    return new Promise<Ergebnisse[A]>((resolve, reject) => {
      const w: Wartend = {
        art, daten, optionen, seit, resolve: (r) => resolve(r as Ergebnisse[A]), reject,
        abbruch: () => {
          const i = this.warteschlange.indexOf(w);
          if (i >= 0) { this.warteschlange.splice(i, 1); reject(abgebrochen()); }
        },
      };
      optionen.signal?.addEventListener("abort", w.abbruch, { once: true });
      this.warteschlange.push(w);
    });
  }

  // In der Reihenfolge des Eingangs an den (neuen oder alten) Kern
  private abarbeiten() {
    for (const w of this.warteschlange.splice(0)) {
      w.optionen.signal?.removeEventListener("abort", w.abbruch);
      this.stellen(w.art, w.daten, w.optionen, w.seit).then(w.resolve, w.reject);
    }
  }

  // Bis alles beantwortet ist, was vor dem Neustart gesendet wurde. Liefert die neuen Handles der Ergebnisse.
  private async abwarten(): Promise<Handle[]> {
    const liste = [...this.unterwegs];
    const neue = (await Promise.all(liste)).flat();
    for (const p of liste) this.unterwegs.delete(p);
    return neue;
  }

  // ── K6: der Wechsel ─────────────────────────────────────────────────────────────────────────────────────────────
  private async wechseln(k6: NeustartOptionen, lebend: Handle[], automatisch = false): Promise<NeustartBericht> {
    const t0 = performance.now();
    const alt = this.endpunkt;
    const altTabelle = this.umschreibung;
    const heapVorher = this.heapStand;
    const schwelle = k6.schwelle ?? K6_SCHWELLE;
    let neu: KernEndpunkt | null = null;
    let bericht: NeustartBericht;
    try {
      if (!alt) throw abgestuerzt();
      // 1. Was noch unterwegs ist, rechnet der alte Worker zu Ende (neue Anfragen warten schon in der Schlange)
      const extra = await this.abwarten();
      // 2. Vorschauen und Teil-Cache räumen selbst ab; was der Haken nennt, wird nicht gerettet
      let ohne = new Set<Handle>();
      try { ohne = new Set(this.vorNeustart?.() ?? []); } catch { /* Beobachter */ }
      const menge = [...new Set([...lebend, ...extra])].filter((h) => istHandle(h) && !ohne.has(h)).sort((a, b) => a - b);
      // 3. Zähler des alten Kerns: der neue setzt sie fort, keine Nummer kommt zweimal vor
      const st = await this.senden(alt, "status", {});
      const handleZaehler = Math.max(altTabelle?.naechstesExtern ?? st.zaehler?.handle ?? 1, (menge.at(-1) ?? 0) + 1);
      const tagZaehler = st.zaehler?.tag;
      // 4. Neuer Worker; die erste Antwort kommt, sobald OpenCascade geladen ist
      neu = this.neuling = k6.erzeugen();
      this.anschliessen(neu);
      await frist(this.senden(neu, "status", {}), K6_START_MS, tr("Der neue Rechenkern startet nicht."));
      const anNeu = <A extends Art>(art: A, daten: Anfragen[A]) => frist(this.senden(neu!, art, daten), K6_ANFRAGE_MS, tr("Der neue Rechenkern antwortet nicht."));
      // 5. Je Handle: schreiben (alt) → lesen unter derselben Nummer (neu) → prüfen. Die lesen-Anfragen gehen in
      //    aufsteigender Reihenfolge hinaus – der Kern nimmt Wunschnummern nur ab seinem Zähler an.
      const paare: [Handle, Handle][] = [];
      const laufend = new Set<Promise<void>>();
      let fehler: unknown = null;
      for (const h of menge) {
        while (laufend.size >= K6_FENSTER && !fehler) await Promise.race(laufend);
        if (fehler) break;
        const intern = altTabelle ? altTabelle.internVon(h) : h;
        if (intern === undefined) continue; // dem alten Kern unbekannt: lebt nicht, nichts zu retten
        let s: Ergebnisse["schreiben"];
        try { s = await this.senden(alt, "schreiben", { handle: intern }); }
        catch (e) {
          if (e instanceof KernFehler && e.code === "nicht_gefunden") continue;
          throw e;
        }
        const p: Promise<void> = this.einlesen(anNeu, h, s, paare)
          .catch((e) => { fehler ??= e ?? new Error(tr`Handle ${h} ließ sich nicht wiederherstellen`); })
          .finally(() => laufend.delete(p));
        laufend.add(p);
      }
      await Promise.all(laufend);
      if (fehler) throw fehler;
      // 6. Zähler fortsetzen – oder Rückfall auf die Umschreibtabelle, wenn der Kern keine Wunschnummern kennt
      let tabelle: Umschreibung | null = null;
      if (paare.every(([h, i]) => h === i)) {
        const z = await anNeu("zaehler", { handle: handleZaehler, ...(tagZaehler !== undefined && { tag: tagZaehler }) });
        if (z.handle < handleZaehler || (tagZaehler !== undefined && z.tag < tagZaehler))
          throw new Error(tr`Zähler nicht fortgesetzt (Handle ${z.handle} < ${handleZaehler} oder Tag ${z.tag} < ${tagZaehler})`);
      } else {
        if (new Set(paare.map(([, i]) => i)).size !== paare.length) throw new Error(tr("Der neue Kern vergab eine Nummer zweimal"));
        tabelle = new Umschreibung(handleZaehler);
        for (const [h, i] of paare) tabelle.setzen(h, i);
        // Tags übersetzt die Tabelle nie: der Kern muss sie fortsetzen, sonst kämen Tags freigegebener Shapes wieder
        if (tagZaehler !== undefined) {
          const z = await anNeu("zaehler", { tag: tagZaehler });
          if (z.tag < tagZaehler) throw new Error(tr`Tag-Zähler nicht fortgesetzt (${z.tag} < ${tagZaehler})`);
        }
      }
      const st2 = await anNeu("status", {});
      if (st2.handles !== paare.length) throw new Error(tr`Der neue Kern hält ${st2.handles} statt ${paare.length} Handles`);
      // 7. Umschalten: erst jetzt, und nur, wenn weder der alte noch der neue Kern inzwischen ausgefallen ist
      if (this.endpunkt !== alt || this.neuling !== neu) throw abgestuerzt();
      this.endpunkt = neu;
      this.neuling = null;
      this.umschreibung = tabelle;
      this.abkoppeln(alt); // beendet den alten Worker – Antworten von ihm kommen nicht mehr an
      this.abweisen(alt); // nur noch denkbar: ein Abzug des Vorrats, der nach dem letzten K6-Schritt hinausging
      neu = null;
      // Vorrat: genau, was der neue Worker hält; Shapes ohne Abzug (der kam beim alten nicht mehr an oder scheiterte) jetzt
      // beim neuen abziehen – vor den wartenden Anfragen. Was nicht unter die Grenze passte, erst wenn wieder Platz ist
      // (wie nach aufraeumen): K6 leert den Vorrat nicht, ein Abzug davon käme nur wieder „voll“ zurück.
      if (this.vorrat) {
        const v = this.vorrat;
        v.behalten(paare.map(([h]) => h));
        for (const h of [...v.ohneDaten("unterwegs"), ...v.ohneDaten("fehler"), ...(v.voll ? [] : v.ohneDatenEntnehmen("voll"))]) this.abziehen(h);
      }
      this.heapStand = st2.heap;
      const nachher = st2.heap ?? 0;
      // Trägt schon die lebende Menge den Heap über die Schwelle, hilft ein weiterer Neustart nicht. Sonst der Zuwachs
      // ab hier – halber Heap, wenn dieser Neustart kaum etwas brachte (sonst folgte jedem Sprung ein nutzloser).
      const zuwachs = k6.zuwachs ?? K6_ZUWACHS;
      const brachte = heapVorher === undefined || heapVorher - nachher >= zuwachs;
      this.k6Basis = nachher;
      this.k6Ab = nachher < schwelle ? Math.min(schwelle, nachher + (brachte ? zuwachs : Math.max(zuwachs, Math.ceil(nachher / 2)))) : nachher + K6_NACHSCHLAG;
      bericht = { ok: true, handles: paare.length, umschreibung: tabelle !== null, heapVorher, heapNachher: st2.heap, ms: performance.now() - t0 };
      if (nachher >= schwelle) this.melden(K6_MELDUNG);
    } catch (e) {
      if (neu && this.neuling === neu) this.neuling = null; // nur den eigenen – nie den eines Ersatz-Versuchs
      if (neu) {
        this.abweisen(neu);
        this.abkoppeln(neu);
      }
      const spaeter = (this.heapStand ?? heapVorher ?? 0) + K6_NACHSCHLAG;
      this.k6Ab = automatisch && (heapVorher ?? 0) < schwelle ? Math.min(schwelle, spaeter) : Math.max(schwelle, spaeter);
      bericht = { ok: false, handles: 0, umschreibung: false, heapVorher, heapNachher: this.heapStand, ms: performance.now() - t0, fehler: e instanceof Error ? e.message : String(e) };
      // der alte Worker rechnet weiter; nur der Zuwachs (noch weit unter der Schwelle) ist kein knapper Speicher
      if (alt && this.endpunkt === alt && !(automatisch && (heapVorher ?? 0) < schwelle)) this.melden(K6_MELDUNG);
    }
    try { this.nachNeustart?.(bericht); } catch { /* Beobachter */ }
    return bericht;
  }

  private async einlesen(anNeu: <A extends Art>(art: A, daten: Anfragen[A]) => Promise<Ergebnisse[A]>, h: Handle, s: Ergebnisse["schreiben"], paare: [Handle, Handle][]) {
    const { handle: i } = await anNeu("lesen", { ...s, handle: h });
    paare.push([h, i]);
    const z = await anNeu("schreiben", { handle: i });
    if (!gleich(s, z)) throw new Error(tr`Handle ${h} kam verändert aus dem neuen Kern zurück`);
  }

  private melden(text: string) {
    try { this.onSpeicherKnapp?.(text); } catch { /* Beobachter */ }
  }

  // ── Vorrat ─────────────────────────────────────────────────────────────────────────────────
  // freigeben und aufraeumen nehmen Shapes erst heraus, wenn der Kern sie ausgeführt hat (seine Antwort ok – auch wenn der
  // Aufrufer inzwischen abbrach): abgebrochen, bevor der Kern dazu kam, oder abgelehnt, lebt das Shape im Kern weiter
  // und muss nach einem Ausfall wiederkommen. Ein Abzug, der vorher ankommt, findet es noch lebend (der Kern arbeitet
  // streng der Reihe nach: er schrieb es vor der Freigabe). Meldet der Kern die Freigabe als abgebrochen, obwohl er sie
  // schon ausgeführt hatte (Abbruch nach dem Rechnen), kommt das Shape nach einem Ausfall zurück – ein Leck bis zum
  // nächsten aufraeumen, nie ein Verlust; Nummern vergibt der Ersatz trotzdem nur neue.
  // Neue Handles werden abgezogen, sobald ihr Ergebnis da ist: dieser Haken hängt vor dem des Aufrufers am Versprechen,
  // der Abzug geht also vor jeder Anfrage hinaus, die auf dem Ergebnis aufbaut – auch vor einer, die abstürzt.
  private vorratNachAusfuehrung<A extends Art>(art: A, daten: Anfragen[A]): (() => void) | undefined {
    const v = this.vorrat!;
    // die Liste beim Absenden kopiert: der Aufrufer darf sie danach ändern
    const liste = (x: unknown): Handle[] => (Array.isArray(x) ? [...x] : []);
    if (art === "freigeben") {
      const hs = liste((daten as Anfragen["freigeben"]).handles);
      return () => v.freigeben(hs);
    }
    if (art !== "aufraeumen") return undefined;
    const lebend = liste((daten as Anfragen["aufraeumen"]).lebend);
    return () => {
      v.behalten(lebend);
      // wieder Platz unter der Grenze: was nicht mehr passte, jetzt abziehen (gesammelt entnommen, siehe vorrat.ts)
      if (!v.voll) for (const h of v.ohneDatenEntnehmen("voll")) this.abziehen(h);
    };
  }

  private vorratFuehren<A extends Art>(art: A, daten: Anfragen[A], p: Promise<Ergebnisse[A]>) {
    const v = this.vorrat!;
    const erzeugt = ERGEBNIS_HANDLES[art].length > 0;
    // Projekt der Desktop-App (lesen brep-bin ohne Netz, mit Tags): die Eingabe ist schon, was der Ersatz lesen würde –
    // kopiert beim Absenden, im selben Augenblick wie postMessage: der Aufrufer darf Puffer und Listen danach ändern,
    // der Vorrat hält nie einen Verweis darauf. new Uint8Array statt slice(): eine Unterart (Node-Buffer) liefert mit
    // slice() nur eine Ansicht. Die Tags eines lesen heben den Höchststand erst, wenn der Kern es annahm (beim Absenden
    // kopiert): ein abgelehntes gab es nie, und fremde Zahlen (2^53 …) vergifteten sonst den Zähler des Ersatzes.
    const l = daten as Anfragen["lesen"];
    const lesenTags = art === "lesen" ? [l.flaechenTags, l.kantenTags].flatMap((ts) => (Array.isArray(ts) ? [...ts] : [])) : [];
    const eingabe: VorratEintrag | undefined =
      art === "lesen" && l.format === "brep-bin" && l.daten instanceof Uint8Array && Array.isArray(l.flaechenTags) && Array.isArray(l.kantenTags)
        ? { daten: new Uint8Array(l.daten), format: l.format, flaechenTags: [...l.flaechenTags], kantenTags: [...l.kantenTags] }
        : undefined;
    p.then((r) => {
      // jede Antwort, die der Oberfläche Tags zeigt (info, tessellieren, schreiben, Historie …), hebt den Höchststand –
      // vor dem Aufrufer, und auch für Shapes, die nie in den Vorrat kommen (der Ersatz vergibt keinen davon neu)
      v.tags(lesenTags);
      v.gesehen(r);
      if (!erzeugt) return;
      const neue = handlesIn(r, ERGEBNIS_HANDLES[art]);
      if (eingabe && neue.length === 1) {
        v.neu(neue);
        this.vorratAblegen(neue[0], eingabe);
        return;
      }
      for (const h of neue) this.abziehen(h);
    }, () => { /* gescheitert: kein neues Handle */ });
  }

  // Ein Handle als brep-bin ohne Netz abziehen (eigene Anfrage, zählt nicht in `offen`). nicht_gefunden: inzwischen
  // freigegeben, kein Verlust. kern_abgestuerzt: bleibt ohne Daten (→ verloren, wenn der Ersatz kommt). Sonst schreibt
  // der Kern dieses Shape nicht: ohne Daten, und der Tag-Zähler des Kerns deckt seine Tags (die Oberfläche kann sie sehen).
  private abziehen(h: Handle) {
    const v = this.vorrat!;
    v.neu([h]);
    this.ueberTabelle("schreiben", { handle: h, format: "brep-bin" }, {}, { intern: true }).then(
      (s) => this.vorratAblegen(h, { daten: kompakt(s.daten), format: s.format, flaechenTags: s.flaechenTags, kantenTags: s.kantenTags }),
      (e: unknown) => {
        const code = e instanceof KernFehler ? e.code : undefined;
        if (code === "nicht_gefunden") return v.vergessen(h);
        if (code === "kern_abgestuerzt") return;
        v.ohneDatenMerken(h, "fehler");
        this.ueberTabelle("status", {}, {}, { intern: true }).then((st) => { if (st.zaehler) v.tags([st.zaehler.tag - 1]); }, () => {});
      },
    );
  }

  private vorratAblegen(h: Handle, e: VorratEintrag) {
    if (this.vorrat!.ablegen(h, e) === "erstmals-voll") this.beobachten(() => this.onVorratVoll?.(VORRAT_MELDUNG));
  }

  // ── Ausfall und Ersatz ─────────────────────────────────────────────────────────────────────
  private beobachten(f: () => void) {
    try { f(); } catch { /* Beobachter dürfen den Kern nie stören */ }
  }

  private zustandMelden() {
    const z = this.zustand;
    if (z === this.gemeldet) return;
    this.gemeldet = z;
    this.beobachten(() => this.onZustand?.(z));
  }

  // Der aktive Worker ist tot: die laufende Anfrage und alles, was er noch vor sich hatte, endet mit kern_abgestuerzt
  // (nie wiederholt), dann der Ersatz – oder „ausgefallen“, wenn die Startgrenze erreicht ist
  private weggestorben(grund: string) {
    const alt = this.endpunkt!;
    this.endpunkt = null;
    this.abkoppeln(alt);
    this.abweisen(alt);
    const kurz = this.bereitSeit === null || performance.now() - this.bereitSeit < this.ausfallOpt!.stabilMs;
    this.bereitSeit = null;
    this.letzterGrund = grund;
    this.fehlstarts = kurz ? this.fehlstarts + 1 : 1;
    const aus = this.fehlstarts >= this.ausfallOpt!.startgrenze;
    // erst umschalten, dann melden: ein Beobachter darf schon vonHandNeuStarten() rufen
    if (aus) this.sperren();
    else void this.erholungBeginnen();
    this.beobachten(() => this.onAusfall?.({ grund, fehlstarts: this.fehlstarts, zustand: aus ? "ausgefallen" : "neustart" }));
    this.zustandMelden();
  }

  // Startgrenze erreicht oder von außen beendet: nichts mehr von selbst, wartende Anfragen scheitern sofort
  private sperren() {
    this.gesperrt = true;
    for (const w of this.warteschlange.splice(0)) {
      w.optionen.signal?.removeEventListener("abort", w.abbruch);
      w.reject(ausgefallenFehler());
    }
  }

  private erholungBeginnen(): Promise<WiederherstellungsBericht> {
    if (this.erholung) return this.erholung;
    const lauf = this.erholen()
      .catch((e): WiederherstellungsBericht => ({ ok: false, handles: 0, verloren: [...this.verlorenOffen], umschreibung: false, versuche: 0, ms: 0, fehler: String(e) }))
      .then((b) => {
        this.erholung = null;
        if (!b.ok) this.sperren();
        this.abarbeiten(); // was während des Ersatzes wartete, zuerst an den neuen Worker – oder es scheitert (ausgefallen)
        this.zustandMelden();
        if (b.ok) {
          this.verlorenOffen.clear(); // gemeldet
          this.beobachten(() => this.onWiederhergestellt?.(b));
        }
        return b;
      });
    this.erholung = lauf;
    this.zustandMelden();
    return lauf;
  }

  // Versuche bis zum Erfolg oder zur Startgrenze; jeder gescheiterte Versuch ist ein Fehlstart
  private async erholen(): Promise<WiederherstellungsBericht> {
    const t0 = performance.now();
    const o = this.ausfallOpt!;
    if (this.wechsel) await this.wechsel; // ein laufender K6 scheitert am toten Worker und gibt seine Schlange frei
    // Auch, was ein gescheiterter Lauf verlor (bis zur Startgrenze), steht im nächsten gelungenen Bericht – nie still
    const verloren = this.verlorenOffen;
    let versuche = 0;
    let fehler = tr("Der Rechenkern ist ausgefallen.");
    while (!this.gesperrt) {
      versuche++;
      const r = await this.ersatzVersuch(verloren);
      if (r.ok) {
        return { ok: true, handles: r.handles, verloren: [...verloren].sort((a, b) => a - b), umschreibung: r.umschreibung, versuche, ms: performance.now() - t0, heapNachher: r.heap };
      }
      fehler = r.fehler;
      if (this.gesperrt) break; // von außen beendet
      this.fehlstarts++;
      const aus = this.fehlstarts >= o.startgrenze;
      this.beobachten(() => this.onAusfall?.({ grund: fehler, fehlstarts: this.fehlstarts, zustand: aus ? "ausgefallen" : "neustart" }));
      if (aus) break;
      await schlafen(Math.min(10_000, o.pauseMs * 2 ** Math.min(this.fehlstarts - 1, 7)));
    }
    return { ok: false, handles: 0, verloren: [...verloren].sort((a, b) => a - b), umschreibung: false, versuche, ms: performance.now() - t0, fehler };
  }

  // Ein Versuch: frischer Worker (Selbsttest), Vorrat aufsteigend unter denselben Nummern lesen, Zähler fortsetzen,
  // prüfen, umschalten. Ein Shape, das der neue Kern ablehnt, ist verloren (der Rest kommt); stirbt der neue Worker beim
  // Lesen, fällt das Shape heraus, das er gerade las (der Kern arbeitet der Reihe nach: das niedrigste offene) – so
  // kommt jeder Versuch weiter als der letzte, wie die Quarantäne des nativen Hosts.
  private async ersatzVersuch(verloren: Set<Handle>): Promise<Versuch> {
    const v = this.vorrat!, k6 = this.k6!;
    // Lebend, aber ohne Daten (Abzug kam nicht mehr an, über der Grenze, nicht schreibbar): nicht wiederherstellbar.
    // Gesammelt entnommen – je Handle vergessen wäre bei vielen Einzelbereichen quadratisch (vorrat.ts)
    for (const h of v.ohneDatenEntnehmen()) verloren.add(h);
    let neu: KernEndpunkt | null = null;
    try {
      neu = this.neuling = k6.erzeugen();
      this.anschliessen(neu);
      const startMs = this.ausfallOpt!.startMs;
      await frist(this.senden(neu, "status", {}), startMs, startetNicht(startMs));
      const anNeu = <A extends Art>(art: A, daten: Anfragen[A]) => frist(this.senden(neu!, art, daten), K6_ANFRAGE_MS, tr("Der neue Rechenkern antwortet nicht."));
      const paare: [Handle, Handle][] = [];
      const laufend = new Set<Promise<void>>();
      const gestorben: Handle[] = []; // lesen, die mit dem neuen Worker endeten
      let tot: unknown = null;
      for (const [h, e] of v.aufsteigend()) {
        while (laufend.size >= K6_FENSTER && !tot) await Promise.race(laufend);
        if (tot || this.neuling !== neu) break;
        const p: Promise<void> = anNeu("lesen", { daten: e.daten, format: e.format, flaechenTags: e.flaechenTags, kantenTags: e.kantenTags, handle: h }).then(
          ({ handle: i }) => void paare.push([h, i]),
          (f: unknown) => {
            if (this.neuling !== neu || (f instanceof KernFehler && f.code === "kern_abgestuerzt")) {
              gestorben.push(h);
              tot ??= f;
            } else {
              verloren.add(h); // dieses Shape liest der neue Kern nicht – der Rest kommt
              v.vergessen(h);
            }
          },
        ).finally(() => laufend.delete(p));
        laufend.add(p);
      }
      await Promise.all(laufend);
      if (gestorben.length) {
        const schuld = Math.min(...gestorben);
        verloren.add(schuld);
        v.vergessen(schuld);
      }
      if (tot || this.neuling !== neu) throw tot ?? new Error(tr("Der neue Rechenkern ist ausgefallen."));
      // Zähler hinter jede je gesehene Nummer (auch verlorener Shapes; jedes Handle im Vorrat kam über neu() und zählt
      // dort mit) – sonst kämen Handle-Nummern oder Tags zweimal vor
      const handleZaehler = Math.max(v.naechstesHandle, this.umschreibung?.naechstesExtern ?? 1);
      const tagZaehler = v.naechsterTag;
      let tabelle: Umschreibung | null = null;
      if (paare.every(([h, i]) => h === i)) {
        const z = await anNeu("zaehler", { handle: handleZaehler, tag: tagZaehler });
        if (z.handle < handleZaehler || z.tag < tagZaehler) throw new Error(tr`Zähler nicht fortgesetzt (Handle ${z.handle} < ${handleZaehler} oder Tag ${z.tag} < ${tagZaehler})`);
      } else {
        if (new Set(paare.map(([, i]) => i)).size !== paare.length) throw new Error(tr("Der neue Kern vergab eine Nummer zweimal"));
        tabelle = new Umschreibung(handleZaehler);
        for (const [h, i] of paare) tabelle.setzen(h, i);
        const z = await anNeu("zaehler", { tag: tagZaehler });
        if (z.tag < tagZaehler) throw new Error(tr`Tag-Zähler nicht fortgesetzt (${z.tag} < ${tagZaehler})`);
      }
      const st = await anNeu("status", {});
      if (st.handles !== paare.length) throw new Error(tr`Der neue Kern hält ${st.handles} statt ${paare.length} Handles`);
      // Umschalten: nur, wenn der neue Worker noch lebt und niemand von außen beendet hat
      if (this.gesperrt || this.neuling !== neu || this.endpunkt !== null) throw abgestuerzt();
      for (const h of v.ohneDatenEntnehmen()) verloren.add(h); // seit Beginn dieses Versuchs ohne Daten: nie still verlieren
      this.endpunkt = neu;
      this.neuling = null;
      this.umschreibung = tabelle;
      neu = null;
      this.bereitSeit = performance.now();
      this.heapStand = st.heap;
      const nachher = st.heap ?? 0;
      const schwelle = k6.schwelle ?? K6_SCHWELLE;
      this.k6Basis = nachher;
      this.k6Ab = nachher < schwelle ? Math.min(schwelle, nachher + (k6.zuwachs ?? K6_ZUWACHS)) : nachher + K6_NACHSCHLAG;
      return { ok: true, handles: paare.length, umschreibung: tabelle !== null, heap: st.heap };
    } catch (e) {
      if (neu && this.neuling === neu) this.neuling = null;
      if (neu) {
        this.abweisen(neu);
        this.abkoppeln(neu);
      }
      return { ok: false, fehler: e instanceof Error ? e.message : String(e) };
    }
  }
}

// Dasselbe Shape: gleiche Tags in gleicher Reihenfolge, BREP gleich bis auf Rundung (siehe brepGleich)
function gleich(a: Ergebnisse["schreiben"], b: Ergebnisse["schreiben"]): boolean {
  const listeGleich = (x: ArrayLike<number>, y: ArrayLike<number>) => {
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  };
  return a.format === b.format && listeGleich(a.flaechenTags, b.flaechenTags) && listeGleich(a.kantenTags, b.kantenTags) && brepGleich(a.daten, b.daten);
}

// BREP-Text Wort für Wort: Aufbau, Flags, Indizes und Orientierungen exakt, Zahlen bis auf 1e-12 · max(1, |x|, |y|) –
// unter 1 also absolut, damit Rauschen um 0 (1e-17 ↔ -0) nicht anschlägt; 1e-12 mm liegt weit unter Precision::Confusion.
// Bytegleich ist die erste Rundreise nicht: OpenCascade normiert Richtungen beim Lesen neu (1 ULP) und schreibt dann
// „-0“ statt „0“ (gemessen an Kegel, Region, Fase, Drehen, jedem Einbacken); ab der zweiten Rundreise steht der
// Text fest. Echte Abweichungen (anderes Shape, verlorene Teilform, falsche Lage) liegen um Größenordnungen darüber.
export function brepGleich(a: Uint8Array, b: Uint8Array): boolean {
  const leer = (c: number) => c === 32 || c === 10 || c === 13 || c === 9;
  const zahl = (d: Uint8Array, von: number, bis: number) => Number(String.fromCharCode(...d.subarray(von, bis)));
  let i = 0, j = 0;
  for (;;) {
    while (i < a.length && leer(a[i])) i++;
    while (j < b.length && leer(b[j])) j++;
    if (i >= a.length || j >= b.length) return i >= a.length && j >= b.length;
    const i0 = i, j0 = j;
    while (i < a.length && !leer(a[i])) i++;
    while (j < b.length && !leer(b[j])) j++;
    if (i - i0 === j - j0) {
      let k = 0;
      while (k < i - i0 && a[i0 + k] === b[j0 + k]) k++;
      if (k === i - i0) continue;
    }
    if (i - i0 > 40 || j - j0 > 40) return false; // keine Zahl
    const x = zahl(a, i0, i), y = zahl(b, j0, j);
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x - y) > 1e-12 * Math.max(1, Math.abs(x), Math.abs(y))) return false;
  }
}

function frist<T>(p: Promise<T>, ms: number, text: string): Promise<T> {
  let uhr: ReturnType<typeof setTimeout> | undefined;
  const ablauf = new Promise<never>((_, nein) => { uhr = setTimeout(() => nein(new KernFehler({ code: "kern_abgestuerzt", text })), ms); });
  return Promise.race([p, ablauf]).finally(() => clearTimeout(uhr));
}
