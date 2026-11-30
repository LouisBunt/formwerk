// Fehlergrenze um die Oberfläche: wirft eine Komponente beim Zeichnen, bleibt das Fenster nicht
// leer stehen. Statt der Oberfläche steht eine Ersatzansicht mit Auswegen:
//   Notsicherung speichern  stößt den vorhandenen Autosave an (projekt.ts autosaveNachsichern: ein laufender Autosave
//                           wird abgewartet, ein laufender Befehl vorher abgebrochen; erst nach der Sitzungsprüfung) –
//                           nach dem Neuladen bietet der Start ihn zum Wiederherstellen an
//   Neu laden               erst die Notsicherung (höchstens NOTSICHERUNG_FRIST_MS), dann lädt die Oberfläche neu
//   Protokoll öffnen        nur in der Desktop-App
//   Beenden                 nur in der Desktop-App: wie Schließen unten – erst die Notsicherung, dann bestätigt (nie am
//                           Hauptprozess vorbei zu: er fragte sonst, und niemand sähe die Frage)
// Schließen: die Nachfrage bei Ungespeichertem gehört zur Oberfläche, die jetzt fehlt (NachfrageFenster in App2). Ohne
// eigenen Weg bliebe das Fenster offen, sobald der Hauptprozess fragt – niemand sähe die Frage. Die Fehlergrenze
// übernimmt sie daher: Notsicherung (höchstens NOTSICHERUNG_FRIST_MS), dann zu. Die Sicherung bleibt liegen und wird
// beim nächsten Start angeboten. „Ungespeichert“ meldet die Sitzung weiter an den Hauptprozess (projekt.ts
// sitzungStarten, außerhalb von App2) – sonst schlösse er nach einer Änderung per Fern, ohne zu fragen.
// Der Fehler geht ins Protokoll: console.error, main.cjs schreibt Fehler der Oberfläche nach formwerk.log.
// Die Szene selbst lebt außerhalb der Komponenten (app/zustand.ts) – ein Fehler beim Zeichnen nimmt sie nicht mit.

import { Component, type ComponentChildren } from "preact";
import { abbrechen, aktiv } from "../../befehle/rahmen.ts";
import { plattform, rahmenPlattform } from "../../plattform.ts";
import { autosaveNachsichern, ungespeichert } from "../projekt.ts";
import { tr } from "../../sprache/sprache.ts";
import "./auswege.css";

// So lange warten Neu laden und Schließen höchstens auf die Notsicherung – hängt die Berechnung, käme sie nie; dann
// bleibt die letzte automatische Sicherung
export const NOTSICHERUNG_FRIST_MS = 5000;

// Der vorhandene Weg: Befehl abbrechen (sonst verweigert der Autosave), kurz auf sein Ende warten, dann sichern – nach
// einem laufenden Autosave noch einmal mit dem Stand von jetzt
export async function notsicherungSpeichern(): Promise<boolean> {
  if (aktiv.peek()) {
    abbrechen("notsicherung");
    for (let i = 0; i < 40 && aktiv.peek(); i++) await new Promise((r) => setTimeout(r, 50));
  }
  return autosaveNachsichern();
}
const neuLadenStandard = () => {
  if (typeof location !== "undefined") location.reload();
};

export const FEHLERGRENZE_TEXT = {
  titel: tr("Hier ist etwas schiefgegangen"),
  text: tr("Ein Teil der Oberfläche ließ sich nicht anzeigen. Deine Teile sind davon nicht betroffen: speichere zur Sicherheit eine Notsicherung und lade die Oberfläche dann neu."),
  laeuft: tr("Notsicherung läuft …"),
  gesichert: tr("Gesichert – nach dem Neuladen bietet Formwerk diesen Stand zum Wiederherstellen an."),
  gespeichert: tr("Alles ist schon gespeichert – Neu laden geht ohne Verlust."),
  gescheitert: tr("Das hat nicht geklappt – es bleibt die letzte automatische Sicherung."),
} as const;

interface Eigenschaften {
  children?: ComponentChildren;
  notsicherung?: () => Promise<boolean>; // Tests: Ersatz für notsicherungSpeichern
  neuLaden?: () => void; // Tests: Ersatz für location.reload
  fristMs?: number; // Tests: statt NOTSICHERUNG_FRIST_MS
}
interface Stand {
  kaputt: boolean;
  sicherung: "offen" | "laeuft" | "gesichert" | "gespeichert" | "gescheitert";
}

const fehlerText = (f: unknown) => (f instanceof Error ? `${f.message}${f.stack ? `\n${f.stack}` : ""}` : String(f));

export class Fehlergrenze extends Component<Eigenschaften, Stand> {
  state: Stand = { kaputt: false, sicherung: "offen" };
  private laufend: Promise<boolean> | null = null; // die Notsicherung, die gerade läuft
  private danach: (() => void)[] = []; // wartet auf sie: Neu laden, Schließen
  private schliessenUebernommen = false;

  static getDerivedStateFromError(): Partial<Stand> {
    return { kaputt: true };
  }

  componentDidCatch(fehler: unknown) {
    console.error(`[Oberfläche] Fehler beim Zeichnen – Ersatzansicht mit Notsicherung: ${fehlerText(fehler)}`);
    if (!this.state.kaputt) this.setState({ kaputt: true });
    if (!this.schliessenUebernommen) {
      this.schliessenUebernommen = true;
      rahmenPlattform.beiSchliessenAnfrage(() => this.erstSichern(() => rahmenPlattform.schliessenBestaetigt()));
    }
  }

  // Eine Notsicherung – läuft schon eine, diese. Das Ergebnis steht danach in der Ersatzansicht.
  private sicherungStarten(): Promise<boolean> {
    if (this.laufend) return this.laufend;
    this.setState({ sicherung: "laeuft" });
    // Ohne Ungespeichertes räumt der Autosave sich gleich wieder weg (projekt.ts) – dann ist die Datei der Stand
    const p = (this.props.notsicherung ?? notsicherungSpeichern)().then(
      (ja) => {
        this.setState({ sicherung: !ja ? "gescheitert" : ungespeichert.peek() ? "gesichert" : "gespeichert" });
        return ja;
      },
      (f: unknown) => {
        console.error(`[Oberfläche] Notsicherung gescheitert: ${fehlerText(f)}`);
        this.setState({ sicherung: "gescheitert" });
        return false;
      },
    );
    this.laufend = p;
    void p.then(() => {
      if (this.laufend === p) this.laufend = null;
    });
    return p;
  }

  sichern = () => {
    if (this.state.sicherung === "laeuft") return;
    void this.sicherungStarten();
  };

  // Vor Neu laden und Schließen: noch eine Notsicherung (der Stand kann sich per Fernsteuerung geändert haben), höchstens
  // fristMs, dann `f`. Was während des Wartens dazukommt, läuft mit derselben Sicherung.
  private erstSichern(f: () => void) {
    this.danach.push(f);
    if (this.danach.length > 1) return;
    let uhr: ReturnType<typeof setTimeout> | undefined;
    const frist = new Promise<void>((ok) => (uhr = setTimeout(ok, this.props.fristMs ?? NOTSICHERUNG_FRIST_MS)));
    void Promise.race([this.sicherungStarten().then(() => {}), frist]).then(() => {
      clearTimeout(uhr);
      for (const g of this.danach.splice(0)) g();
    });
  }

  neuLaden = () => this.erstSichern(this.props.neuLaden ?? neuLadenStandard);
  beenden = () => this.erstSichern(() => rahmenPlattform.schliessenBestaetigt());

  render() {
    if (!this.state.kaputt) return this.props.children;
    const s = this.state.sicherung ?? "offen"; // SSR ersetzt den Stand durch getDerivedStateFromError, statt ihn zu mischen
    return (
      <div class="fehlergrenze" role="alert" data-testid="fehlergrenze">
        <div class="fg-karte">
          <h1>{FEHLERGRENZE_TEXT.titel}</h1>
          <p>{FEHLERGRENZE_TEXT.text}</p>
          <div class="fg-knoepfe">
            <button type="button" class="primaer" data-testid="fehlergrenze-notsicherung" disabled={s === "laeuft"} onClick={this.sichern}>
              {tr("Notsicherung speichern")}
            </button>
            <button type="button" data-testid="fehlergrenze-neu-laden" title={tr("Vorher wird noch eine Notsicherung gespeichert")} onClick={this.neuLaden}>
              {tr("Neu laden")}
            </button>
            {rahmenPlattform.protokollMoeglich && (
              <button type="button" data-testid="fehlergrenze-protokoll" onClick={() => void rahmenPlattform.protokollOeffnen().catch(() => {})}>
                {tr("Protokoll öffnen")}
              </button>
            )}
            {plattform.istDesktop && (
              <button type="button" data-testid="fehlergrenze-beenden" title={tr("Formwerk schließen – was nicht gespeichert ist, kommt vorher in eine Notsicherung")} onClick={this.beenden}>
                {tr("Beenden")}
              </button>
            )}
          </div>
          {s !== "offen" && (
            <p class="fg-stand" data-testid="fehlergrenze-stand">
              {FEHLERGRENZE_TEXT[s]}
            </p>
          )}
        </div>
      </div>
    );
  }
}
