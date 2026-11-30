// Oberflächenseite des Netz-Kerns: typisierte Anfragen als Promises. Im Browser/Electron an einen eigenen
// Worker (worker.ts), in Node (Tests, Skripte) direkt im selben Prozess.
// - Eingänge werden kopiert, nie übertragen: Szenen-Netze sind geteilt und dürfen nicht „detached“ werden.
// - Stürzt der Worker ab oder ist sein Speicher voll („speicher“), startet die nächste Anfrage einen frischen
//   (der WASM-Heap schrumpft nie – ein neuer Worker ist der einzige Weg zurück).
// - Fortschritt (1.1, „umwandeln“): der Worker meldet Anteil und Schritt, `fortschritt` bekommt sie (nicht mehr nach
//   einem Abbruch). Direkt in Node prüft jeder Fortschritt das Signal und bricht mit „abgebrochen“ ab.
// - Abbrechen (AbortSignal, z. B. Esc im Befehl) beendet den Worker: WASM-Rechnungen lassen sich nicht anhalten.
//   Die übrigen offenen Anfragen (z. B. Anzeige eines anderen Netzes) gehen an den frischen Worker, statt mit
//   abgebrochen zu werden.

import type { NetzAnfragen, NetzArt, NetzErgebnisse } from "./logik.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { fehlerAusDaten, NetzFehler, type NetzFehlerDaten } from "./typen.ts";
import { tr, workerName } from "../sprache/sprache.ts";

export type NetzFortschritt = (anteil: number, text: string) => void;
export interface NetzAnfrageOptionen {
  signal?: AbortSignal;
  fortschritt?: NetzFortschritt;
}
export interface NetzDienst {
  anfrage<A extends NetzArt>(art: A, daten: NetzAnfragen[A], o?: NetzAnfrageOptionen): Promise<NetzErgebnisse[A]>;
}

type Antwort = { id: number; ok: true; ergebnis: unknown } | { id: number; ok: false; fehler: NetzFehlerDaten } | { id: number; fortschritt: number; text: string };
type Wartend = { erfuellen: (e: unknown) => void; ablehnen: (e: Error) => void; fortschritt?: NetzFortschritt; nachricht: { id: number; art: NetzArt; daten: unknown; gefuehrt: boolean } };

export const netzZaehler = { anfragen: 0, offen: 0, neustarts: 0 }; // für Tests und Diagnose

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt es in Alltagssprache (befehle/fassung.ts). Die
// Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  absturz: (grund: string) => tr`Netz-Kern abgestürzt: ${grund || tr("Worker-Fehler")}`,
  unlesbar: tr("Netz-Kern: Nachricht nicht lesbar"),
} as const;

class WorkerDienst implements NetzDienst {
  private worker: Worker | null = null;
  private naechste = 1;
  private wartend = new Map<number, Wartend>();

  private holen(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: workerName("netz") });
    w.onmessage = (ev: MessageEvent<Antwort>) => {
      if ("fortschritt" in ev.data) {
        const { fortschritt, text } = ev.data;
        try {
          this.wartend.get(ev.data.id)?.fortschritt?.(fortschritt, text);
        } catch {
          /* Beobachter */
        }
        return;
      }
      const x = this.wartend.get(ev.data.id);
      this.wartend.delete(ev.data.id);
      netzZaehler.offen = this.wartend.size;
      if (!x) return;
      if (ev.data.ok) x.erfuellen(ev.data.ergebnis);
      else {
        const f = fehlerAusDaten(ev.data.fehler);
        if (f.art === "speicher") this.neustart(null); // frischer Heap für die nächste Anfrage
        x.ablehnen(f);
      }
    };
    w.onerror = (ev) => this.neustart(new NetzFehler("unbekannt", inGefuehrt() ? tr`Die Rechnung mit STL-Teilen ist abgestürzt: ${ev.message || tr("Fehler im Hintergrundprozess")}` : WERKSTATT_TEXTE.absturz(ev.message), { reparierbar: false }));
    w.onmessageerror = () => this.neustart(new NetzFehler("unbekannt", inGefuehrt() ? tr("Die Rechnung mit STL-Teilen hat eine unlesbare Antwort geliefert") : WERKSTATT_TEXTE.unlesbar, { reparierbar: false }));
    this.worker = w;
    return w;
  }

  // Worker beenden; offene Anfragen mit `grund` ablehnen (null: nur beenden, wenn nichts mehr offen ist)
  private neustart(grund: Error | null) {
    if (!grund && this.wartend.size) return;
    this.worker?.terminate();
    this.worker = null;
    netzZaehler.neustarts++;
    for (const w of this.wartend.values()) w.ablehnen(grund!);
    this.wartend.clear();
    netzZaehler.offen = 0;
  }

  // Eine Anfrage abbrechen: Worker beenden, sie ablehnen, die übrigen an einen frischen Worker schicken
  private abbrechen(id: number) {
    const x = this.wartend.get(id);
    if (!x) return;
    this.wartend.delete(id);
    this.worker?.terminate();
    this.worker = null;
    netzZaehler.neustarts++;
    x.ablehnen(new NetzFehler("abgebrochen", tr("Abgebrochen"), { reparierbar: false }));
    netzZaehler.offen = this.wartend.size;
    if (this.wartend.size) {
      const w = this.holen();
      for (const r of this.wartend.values()) w.postMessage(r.nachricht);
    }
  }

  anfrage<A extends NetzArt>(art: A, daten: NetzAnfragen[A], o: NetzAnfrageOptionen = {}): Promise<NetzErgebnisse[A]> {
    if (o.signal?.aborted) return Promise.reject(new NetzFehler("abgebrochen", tr("Abgebrochen"), { reparierbar: false }));
    const id = this.naechste++;
    netzZaehler.anfragen++;
    return new Promise<NetzErgebnisse[A]>((erfuellen, ablehnen) => {
      const abbruch = () => this.abbrechen(id);
      o.signal?.addEventListener("abort", abbruch, { once: true });
      const ende = () => o.signal?.removeEventListener("abort", abbruch);
      // Die Anordnung reist mit: Meldungen des Workers sagen es in „Geführt“ in Alltagssprache (befehle/fassung.ts)
      const nachricht = { id, art, daten, gefuehrt: inGefuehrt() };
      this.wartend.set(id, { erfuellen: (e) => (ende(), erfuellen(e as NetzErgebnisse[A])), ablehnen: (e) => (ende(), ablehnen(e)), fortschritt: o.fortschritt, nachricht });
      netzZaehler.offen = this.wartend.size;
      this.holen().postMessage(nachricht);
    });
  }
}

// Direkt (Node): gleiche Logik, gleiche Fehler; Ergebnisse ohne Übertragung
function direktDienst(): NetzDienst {
  return {
    async anfrage(art, daten, o = {}) {
      if (o.signal?.aborted) throw new NetzFehler("abgebrochen", tr("Abgebrochen"), { reparierbar: false });
      netzZaehler.anfragen++;
      const [{ ausfuehren }, { manifoldLaden }] = await Promise.all([import("./logik.ts"), import("./manifold.ts")]);
      const fortschritt = (anteil: number, text: string) => {
        if (o.signal?.aborted) throw new NetzFehler("abgebrochen", tr("Abgebrochen"), { reparierbar: false });
        try {
          o.fortschritt?.(anteil, text);
        } catch {
          /* Beobachter */
        }
      };
      return (await ausfuehren(art, daten, () => manifoldLaden(), fortschritt)).ergebnis;
    },
  };
}

let dienst: NetzDienst | null = null;
export function netzDienst(): NetzDienst {
  dienst ??= typeof window !== "undefined" && typeof Worker !== "undefined" ? new WorkerDienst() : direktDienst();
  return dienst;
}
// Tests: eigenen Dienst einsetzen (null: wieder automatisch)
export const netzDienstSetzen = (d: NetzDienst | null) => void (dienst = d);
