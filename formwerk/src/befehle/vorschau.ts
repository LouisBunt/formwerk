// Vorschau-Takt für Befehle (Plasticity-Prinzip „die neueste Anfrage gewinnt“): Beim Ziehen an einem Griff
// kommen Parameter schneller, als der Kern rechnen kann. Es läuft höchstens eine Berechnung; während sie
// läuft, wird nur der jeweils neueste Parameter gemerkt, Zwischenstände fallen weg.
// Scheitert eine Vorschau, bleibt die letzte gültige stehen („zuletzt gültige Vorschau“).
// Derselbe Parameter noch einmal rechnet nicht neu (beim Ziehen ist es im selben Rasterschritt viele Bilder lang
// derselbe Wert) – weder während er gerechnet wird, noch wenn sein Ergebnis steht, noch wenn der Kern ihn eben als
// nicht baubar abgelehnt hat. Verglichen wird mit Object.is: Zahlen und Texte nach Wert, Objekte nach Identität – wer
// mit denselben Werten neu rechnen lassen will, gibt ein neues Objekt.
import type { FehlerCode } from "../kern2/protokoll.ts";

export interface VorschauErgebnis<E> {
  ergebnis: E | null; // letzte gültige Vorschau
  fehler: Error | null; // Fehler der neuesten Berechnung (null = sie war gültig)
  veraltet: boolean; // es wartet schon ein neuerer Parameter
}

export class Vorschau<P, E> {
  private laeuft = false;
  private inArbeit: { p: P; generation: number } | null = null; // der Parameter, den der Kern gerade rechnet
  private wartend: { p: P } | null = null;
  private ergebnis: E | null = null;
  private ergebnisParameter: P | null = null; // zu welchem Parameter `ergebnis` gehört
  private fehler: Error | null = null;
  private abgelehnt: { p: P } | null = null; // an diesem Parameter liegt `fehler` – der Kern kann ihn nicht bauen
  private generation = 0;
  private leerlauf: (() => void)[] = [];
  private rechnen: (p: P) => Promise<E>;
  private freigeben?: (e: E) => void;
  onAenderung?: (z: VorschauErgebnis<E>) => void;

  // `freigeben`: altes Vorschau-Ergebnis wird ersetzt (z. B. Kern-Handle zum Aufräumen vormerken)
  constructor(rechnen: (p: P) => Promise<E>, freigeben?: (e: E) => void) {
    this.rechnen = rechnen;
    this.freigeben = freigeben;
  }

  get zustand(): VorschauErgebnis<E> {
    return { ergebnis: this.ergebnis, fehler: this.fehler, veraltet: this.wartend !== null };
  }

  // Ergebnis genau für diesen Parameter vorhanden (Bestätigen kann es übernehmen statt neu zu rechnen)?
  passtZu(p: P): boolean {
    return this.ergebnis !== null && this.fehler === null && this.wartend === null && Object.is(this.ergebnisParameter, p);
  }

  setze(p: P) {
    const a = this.inArbeit;
    // eine Rechnung, die verwerfen oder uebernehmen abgebrochen hat, zählt nicht mehr
    const wirdGerechnet = a !== null && a.generation === this.generation && Object.is(a.p, p);
    const stehtSchon = a === null && (this.passtZu(p) || (this.abgelehnt !== null && Object.is(this.abgelehnt.p, p)));
    if (wirdGerechnet || stehtSchon) {
      this.wartend = null; // die neueste gewinnt auch hier: ein älterer Parameter, der noch wartete, ist überholt
      return;
    }
    this.wartend = { p };
    if (!this.laeuft) void this.schleife();
  }

  // Wartet, bis keine Berechnung mehr läuft und nichts mehr wartet (für Bestätigen und Tests)
  untaetig(): Promise<void> {
    if (!this.laeuft && !this.wartend) return Promise.resolve();
    return new Promise((r) => this.leerlauf.push(r));
  }

  // Abbrechen: späte Ergebnisse werden verworfen, das aktuelle freigegeben
  verwerfen() {
    this.generation++;
    this.wartend = null;
    if (this.ergebnis !== null) this.freigeben?.(this.ergebnis);
    this.ergebnis = null;
    this.ergebnisParameter = null;
    this.fehler = null;
    this.abgelehnt = null;
  }

  // Ergebnis übernehmen (Bestätigen): gehört danach dem Aufrufer, wird hier nicht mehr freigegeben
  uebernehmen(): E | null {
    const e = this.ergebnis;
    this.ergebnis = null;
    this.ergebnisParameter = null;
    this.generation++;
    return e;
  }

  private async schleife() {
    this.laeuft = true;
    while (this.wartend) {
      const { p } = this.wartend;
      this.wartend = null;
      const gen = this.generation;
      this.inArbeit = { p, generation: gen };
      try {
        const e = await this.rechnen(p);
        this.inArbeit = null;
        if (gen !== this.generation) {
          this.freigeben?.(e); // inzwischen abgebrochen
          continue;
        }
        if (this.ergebnis !== null) this.freigeben?.(this.ergebnis);
        this.ergebnis = e;
        this.ergebnisParameter = p;
        this.fehler = null;
        this.abgelehnt = null;
      } catch (f) {
        this.inArbeit = null;
        if (gen !== this.generation) continue;
        this.fehler = f instanceof Error ? f : new Error(String(f));
        // Nur was der Kern an der Geometrie oder der Eingabe ablehnt, scheitert beim nächsten Mal genauso. Alles andere
        // (Kern unterbrochen, Abbruch, Handle fehlt) kann beim nächsten Versuch gelingen und wird wieder gerechnet.
        // Am Code erkannt, nicht an der Klasse: der native Kern wirft seine Fehler ohne die Klasse aus dem Protokoll.
        const code = (f as { code?: unknown } | null)?.code;
        const endgueltig = code === ("geometrie_fehlgeschlagen" satisfies FehlerCode) || code === ("ungueltige_eingabe" satisfies FehlerCode);
        this.abgelehnt = endgueltig ? { p } : null;
      }
      this.onAenderung?.(this.zustand);
    }
    this.laeuft = false;
    for (const r of this.leerlauf.splice(0)) r();
  }
}
