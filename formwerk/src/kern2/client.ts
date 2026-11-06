import { KernFehler, type Abbruch, type Anfrage, type AnfrageOptionen, type Anfragen, type Antwort, type Art, type Ergebnisse, type Handle, type KernV2 } from "./protokoll.ts";
import { ERGEBNIS_HANDLES, handlesIn, istHandle, type Uebersetzt, Umschreibung } from "./umschreiben.ts";

/** Kleinster gemeinsamer Nenner von DOM-MessagePort und Worker. */
export interface KernEndpunkt {
  postMessage(nachricht: Anfrage | Abbruch): void;
  onmessage: ((ev: MessageEvent<Antwort>) => void) | null;
  onmessageerror?: ((ev: MessageEvent) => void) | null;
  start?(): void;
  close?(): void;
  terminate?(): void;
}

// ── K6: Speicher-Neustart des WASM-Workers mit Handle-Erhalt (Plan §2.3, Wiederherstellungsvertrag) ──────────────
// Der WASM-Heap wächst nur (bis Restpunkt 0.8 verlor OpenCascade je Boolean ~180 KB, je BRepCheck ~275 KB – behoben mit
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
// Schwelle gesenkt (W2b-2, Louis 22.10.: „Kern-Neustart häufiger“): neben der festen Grenze zählt der Zuwachs seit dem
// Start bzw. dem letzten Neustart. Gemessen wird `wasmMemory.buffer.byteLength` – der wächst in Sprüngen (Emscripten:
// +20 %, gemessen 100 → 127 → 163 MB; vor dem Leck-Fix je Eurorack-Panel 8 TE ≈ 2,3 MB, erster Sprung nach ~22 Bauten,
// seitdem 60 Bauten ohne Sprung). Mit K6_ZUWACHS unter einem Sprung folgt auf jeden Sprung beim nächsten `aufraeumen` ein Neustart: der
// Heap bleibt beim Start-Heap plus höchstens einem Sprung, 20 Neubauten wachsen nicht über +10 MB (F2 §12, scripts/
// k6-test.ts). Bringt ein Neustart weniger als den Zuwachs zurück (die lebende Menge selbst ist so groß), wartet der
// nächste auf das Wachstum um den halben Heap – Neustarts kosten ~1 s plus die lebende Menge.
export const K6_SCHWELLE = 2 ** 30; // 1 GiB – weit unter der 4-GB-Grenze von wasm32: Platz für schreiben im alten Heap
export const K6_ZUWACHS = 8 * 2 ** 20; // Zuwachs seit Start/Neustart, ab dem der Neustart fällig ist
export const K6_NACHSCHLAG = 256 * 2 ** 20; // nach einem Fehlschlag erst wieder ab Heap + Nachschlag versuchen
export const K6_MELDUNG = "Speicher knapp – speichern und neu starten";
const K6_FENSTER = 16; // höchstens so viele Handles zugleich zwischen „geschrieben“ und „geprüft“ (Speicher im UI-Faden)
const K6_START_MS = 30000; // so lange darf der neue Worker zum Laden von OpenCascade brauchen
const K6_ANFRAGE_MS = 120000; // je Anfrage an den neuen Worker: schweigt er länger, scheitert der Wechsel (statt ewig zu warten)

export interface NeustartOptionen {
  erzeugen(): KernEndpunkt; // neuer Worker (gleiche Art wie der erste)
  schwelle?: number; // Heap in Bytes, ab dem der Neustart fällig ist (Standard K6_SCHWELLE)
  zuwachs?: number; // Zuwachs in Bytes über den Heap nach Start/Neustart, ab dem er fällig ist (Standard K6_ZUWACHS)
  automatisch?: boolean; // nach `aufraeumen` zwischen Befehlen (Standard: ja); sonst nur über neustarten()
}
export interface PortKernOptionen {
  neustart?: NeustartOptionen; // nur der WASM-Worker; der native Host hat sein Journal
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

interface Offen {
  endpunkt: KernEndpunkt;
  resolve(r: Ergebnisse[Art]): void;
  reject(e: KernFehler): void;
  aufraeumen(): void;
  signal?: AbortSignal;
  fortschritt?: (anteil: number) => void;
}
interface Wartend {
  art: Art;
  daten: Anfragen[Art];
  optionen: AnfrageOptionen;
  resolve(r: Ergebnisse[Art]): void;
  reject(e: unknown): void;
  abbruch(): void;
}
const abgestuerzt = () => new KernFehler({ code: "kern_abgestuerzt", text: "Der Rechenkern wurde unterbrochen." });
const abgebrochen = () => new KernFehler({ code: "abgebrochen", text: "Die Anfrage wurde abgebrochen." });

export class PortKern implements KernV2 {
  private endpunkt: KernEndpunkt | null = null;
  private naechsteId = 1;
  private anfragen = new Map<number, Offen>();
  onNeustart?: () => void;
  // K6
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
  /** K6 beginnt: Vorschauen abbrechen, Teil-Cache leeren (G5). Zurückgegebene Handles werden nicht gerettet – nur
   *  solche, die nach §1.3 Nr. 15 freigegeben werden dürften (Cache-Zähler 0, weder Szene noch Verlauf). */
  vorNeustart?: () => Iterable<Handle> | void;
  /** Nach jedem K6-Versuch (Diagnose, Tests). */
  nachNeustart?: (b: NeustartBericht) => void;

  get offen() { return this.anfragen.size + this.warteschlange.length; }
  /** Letzte Heap-Größe des Kerns in Bytes (jede Antwort des WASM-Workers bringt sie mit). */
  get heap() { return this.heapStand; }
  get neustartFaellig() { return this.k6 !== null && this.heapStand !== undefined && this.heapStand >= this.k6Ab; }
  get laufenderNeustart() { return this.wechsel; }

  constructor(endpunkt: KernEndpunkt, optionen: PortKernOptionen = {}) {
    this.k6 = optionen.neustart ?? null;
    this.k6Ab = optionen.neustart?.schwelle ?? K6_SCHWELLE;
    this.verbinden(endpunkt);
  }

  /** Der Client bleibt beim Host-Neustart dieselbe Instanz. Keine Anfrage wird wiederholt. */
  verbinden(endpunkt: KernEndpunkt, neustart = false) {
    if (this.endpunkt) this.ausgefallen();
    this.endpunkt = endpunkt;
    this.umschreibung = null; // ein neuer Host bringt seine Nummern selbst mit (Journal)
    this.anschliessen(endpunkt);
    if (neustart) { try { this.onNeustart?.(); } catch { /* Beobachter */ } }
  }

  ausgefallen() {
    const alt = this.endpunkt;
    this.endpunkt = null;
    if (alt) this.abkoppeln(alt);
    this.abweisen(null); // auch ein laufender K6 endet damit (seine Anfragen scheitern)
    for (const w of this.warteschlange.splice(0)) {
      w.optionen.signal?.removeEventListener("abort", w.abbruch);
      w.reject(abgestuerzt());
    }
  }

  anfrage<A extends Art>(art: A, daten: Anfragen[A], optionen: AnfrageOptionen = {}): Promise<Ergebnisse[A]> {
    if (optionen.signal?.aborted) return Promise.reject(abgebrochen());
    if (this.wechsel) return this.einreihen(art, daten, optionen);
    const allein = this.anfragen.size === 0;
    const p = this.ueberTabelle(art, daten, optionen);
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

  // `automatisch`: nach `aufraeumen` – ein Fehlschlag unter der festen Schwelle (nur Zuwachs) meldet nicht „Speicher
  // knapp“: der alte Worker hat noch reichlich Platz, der nächste Versuch kommt erst ab Heap + K6_NACHSCHLAG.
  private wechselStarten(lebend: Iterable<Handle>, automatisch: boolean): Promise<NeustartBericht> {
    if (this.wechsel) return this.wechsel;
    if (!this.k6) return Promise.reject(new KernFehler({ code: "nicht_unterstuetzt", text: "Dieser Kern hat keinen Speicher-Neustart (K6 gibt es nur für den WASM-Worker)." }));
    const lauf = this.wechseln(this.k6, [...lebend], automatisch).finally(() => {
      this.wechsel = null;
      this.abarbeiten();
    });
    this.wechsel = lauf;
    return lauf;
  }

  // ── Transport ─────────────────────────────────────────────────────────────────────────────────────────────────
  private anschliessen(endpunkt: KernEndpunkt) {
    const ausfall = () => this.ausfall(endpunkt);
    endpunkt.onmessage = ({ data: a }) => this.empfangen(endpunkt, a);
    endpunkt.onmessageerror = ausfall;
    // Electron ergänzt an DOM-Ports ein close-Ereignis. Worker melden Fehler am Worker selbst.
    const ereignisse = endpunkt as unknown as EventTarget;
    ereignisse.addEventListener?.("close", ausfall);
    ereignisse.addEventListener?.("error", ausfall);
    endpunkt.start?.();
  }

  private abkoppeln(e: KernEndpunkt) {
    e.onmessage = null;
    e.onmessageerror = null;
    e.close?.();
    e.terminate?.();
  }

  // Ausfall des aktiven Kerns: alles endet. Ein K6-Neuling (oder ein schon abgekoppelter alter Worker): nur seine Anfragen –
  // und der Neuling ist danach nicht mehr ansprechbar (auch wenn gerade keine Anfrage offen war), der Wechsel scheitert.
  private ausfall(endpunkt: KernEndpunkt) {
    if (endpunkt === this.endpunkt) return this.ausgefallen();
    if (endpunkt === this.neuling) this.neuling = null;
    this.abweisen(endpunkt);
  }

  private abweisen(endpunkt: KernEndpunkt | null) {
    for (const [id, p] of this.anfragen) {
      if (endpunkt !== null && p.endpunkt !== endpunkt) continue;
      this.anfragen.delete(id);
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
    this.anfragen.delete(a.id);
    p.aufraeumen();
    if (a.heap !== undefined && endpunkt === this.endpunkt) {
      this.heapStand = a.heap;
      // Erste Heap-Angabe des Workers: Grundlage für den Zuwachs
      if (this.k6 && this.k6Basis === undefined) {
        this.k6Basis = a.heap;
        this.k6Ab = Math.min(this.k6Ab, a.heap + (this.k6.zuwachs ?? K6_ZUWACHS));
      }
    }
    if (p.signal?.aborted) p.reject(abgebrochen());
    else if (a.ok) p.resolve(a.ergebnis);
    else p.reject(new KernFehler(a.fehler));
  }

  private senden<A extends Art>(endpunkt: KernEndpunkt, art: A, daten: Anfragen[A], optionen: AnfrageOptionen = {}): Promise<Ergebnisse[A]> {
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
      });
      signal?.addEventListener("abort", abbrechen, { once: true });
      try { endpunkt.postMessage({ id, art, daten } as Anfrage); }
      catch (e) {
        this.anfragen.get(id)?.aufraeumen();
        this.anfragen.delete(id);
        reject(new KernFehler({ code: "ungueltige_eingabe", text: `Anfrage kann nicht übertragen werden: ${String(e)}` }));
      }
    });
  }

  // Normalfall ohne Tabelle; nach einem K6-Rückfall übersetzt die Umschreibtabelle hin und zurück (die Szene merkt nichts)
  private ueberTabelle<A extends Art>(art: A, daten: Anfragen[A], optionen: AnfrageOptionen): Promise<Ergebnisse[A]> {
    const endpunkt = this.endpunkt;
    if (!endpunkt) return Promise.reject(abgestuerzt());
    const u = this.umschreibung;
    if (!u) return this.senden(endpunkt, art, daten, optionen);
    if (art === "zaehler") // Handle-Nummern führt hier die Tabelle; der Kern zählt nur die Tags
      return this.senden(endpunkt, art, daten, optionen).then((r) => {
        const h = (daten as Anfragen["zaehler"]).handle;
        if (h !== undefined) u.naechstesExtern = Math.max(u.naechstesExtern, h);
        return { ...(r as Ergebnisse["zaehler"]), handle: u.naechstesExtern } as Ergebnisse[A];
      });
    let t: Uebersetzt<A>;
    try { t = u.anfrage(art, daten); }
    catch (e) { return Promise.reject(e); }
    return this.senden(endpunkt, art, t.daten, optionen).then(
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
  private einreihen<A extends Art>(art: A, daten: Anfragen[A], optionen: AnfrageOptionen): Promise<Ergebnisse[A]> {
    return new Promise<Ergebnisse[A]>((resolve, reject) => {
      const w: Wartend = {
        art, daten, optionen, resolve: (r) => resolve(r as Ergebnisse[A]), reject,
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
      this.anfrage(w.art, w.daten, w.optionen).then(w.resolve, w.reject);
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
      // 2. Vorschauen und Teil-Cache (G5) räumen selbst ab; was der Haken nennt, wird nicht gerettet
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
      await frist(this.senden(neu, "status", {}), K6_START_MS, "Der neue Rechenkern startet nicht.");
      const anNeu = <A extends Art>(art: A, daten: Anfragen[A]) => frist(this.senden(neu!, art, daten), K6_ANFRAGE_MS, "Der neue Rechenkern antwortet nicht.");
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
          .catch((e) => { fehler ??= e ?? new Error(`Handle ${h} ließ sich nicht wiederherstellen`); })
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
          throw new Error(`Zähler nicht fortgesetzt (Handle ${z.handle} < ${handleZaehler} oder Tag ${z.tag} < ${tagZaehler})`);
      } else {
        if (new Set(paare.map(([, i]) => i)).size !== paare.length) throw new Error("Der neue Kern vergab eine Nummer zweimal");
        tabelle = new Umschreibung(handleZaehler);
        for (const [h, i] of paare) tabelle.setzen(h, i);
        // Tags übersetzt die Tabelle nie: der Kern muss sie fortsetzen, sonst kämen Tags freigegebener Shapes wieder
        if (tagZaehler !== undefined) {
          const z = await anNeu("zaehler", { tag: tagZaehler });
          if (z.tag < tagZaehler) throw new Error(`Tag-Zähler nicht fortgesetzt (${z.tag} < ${tagZaehler})`);
        }
      }
      const st2 = await anNeu("status", {});
      if (st2.handles !== paare.length) throw new Error(`Der neue Kern hält ${st2.handles} statt ${paare.length} Handles`);
      // 7. Umschalten: erst jetzt, und nur, wenn weder der alte noch der neue Kern inzwischen ausgefallen ist
      if (this.endpunkt !== alt || this.neuling !== neu) throw abgestuerzt();
      this.endpunkt = neu;
      this.neuling = null;
      this.umschreibung = tabelle;
      this.abkoppeln(alt); // beendet den alten Worker – Antworten von ihm kommen nicht mehr an
      neu = null;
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
      this.neuling = null;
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
    if (!gleich(s, z)) throw new Error(`Handle ${h} kam verändert aus dem neuen Kern zurück`);
  }

  private melden(text: string) {
    try { this.onSpeicherKnapp?.(text); } catch { /* Beobachter */ }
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
// „-0“ statt „0“ (gemessen 20.10.: Kegel, Region, Fase, Drehen, jedes Einbacken); ab der zweiten Rundreise steht der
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
