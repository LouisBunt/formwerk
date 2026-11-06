// Zustand der Oberfläche 2.0: Verlauf (Snapshot-Undo) + Signals für Ansicht und Leisten.
// Nach jeder Änderung räumt der Kern auf (Markieren-und-Aufräumen, Fahrplan Abschnitt 2) – gebündelt.

import { batch, effect, signal } from "@preact/signals";
import { abbrechen, aktiv, belegteHandles, meldung, rahmenEinrichten } from "../befehle/rahmen.ts";
import type { Handle, KernV2 } from "../kern2/protokoll.ts";
import { schnitt } from "./ansicht/schnitt.ts";
import { ebenenNachfuehren, lageAus, type NachfuehrHilfe } from "../szene/ebenen.ts";
import { auswahlBereinigen, handlesVon, leererZustand, type Zustand } from "../szene/szene.ts";
import { sperreAnwenden } from "../szene/sperre.ts";
import { type Eintrag, type Herkunft, type Marke, type SchrittQuelle, Verlauf, type VerlaufSchritte } from "../szene/verlauf.ts";
import { verlaufAusDatei } from "../szene/verlauf-datei.ts";
import { eigentumEinrichten } from "../werkzeuge/werkzeugbau.ts";

export type AuswahlModus = "koerper" | "flaeche" | "kante" | "kurve";

let verlauf = new Verlauf(leererZustand());
// Ohne app/ebenen.ts (Tests ohne Anzeige): keine Kern-Info – Ebenen bleiben stehen, gelöschte Ziele verwaisen trotzdem
const OHNE_ANZEIGE: NachfuehrHilfe = {
  quelle: (s) => ({
    flaeche: () => null,
    kante: () => null,
    lage: (objekt) => {
      const o = s.objekte.get(objekt);
      return o?.art === "koerper" ? lageAus(o.platzierung) : null;
    },
    ebene: (objekt) => {
      const o = s.objekte.get(objekt);
      return o?.art === "ebene" ? o.ebene : null;
    },
  }),
  letzte: () => undefined,
};
let kern: KernV2 | null = null;
const regionenHandles = new Set<number>(); // vom Regionen-Cache belegt (siehe regionen.ts)

export const zustand = signal<Zustand>(verlauf.zustand);
export const kannZurueck = signal(false);
export const kannVor = signal(false);
export const schrittName = signal<{ zurueck: string | null; vor: string | null }>({ zurueck: null, vor: null });
// Alle Schritte für die Verlaufsleiste der Werkstatt (F14 §4); `epoche` zählt jede Änderung des Verlaufs
export const verlaufStand = signal<VerlaufSchritte>(verlauf.schritte());
export const auswahlModus = signal<AuswahlModus>("koerper");
export const sucheOffen = signal(false);
export const kernBereit = signal(false);
// Zählt jede Zustandsänderung (Fernsteuerung: szene.lesen → erwarteterStand). Anders als die Epoche des Verlaufs
// beginnt er bei Projekt neu/öffnen nicht von vorn – so erkennt ein Client auch einen Projektwechsel. Start bei der
// Ladezeit (ms) statt 0: nach einem Neuladen der Seite liegt er über jedem alten Stand (so viele Änderungen je ms
// gibt es nicht), ein erwarteterStand von vorher passt also nie zufällig wieder.
export const stand = signal(Date.now());

// Offene Anfragen zählen: Aufräumen darf nur laufen, wenn jede Antwort da ist (siehe aufraeumenPlanen)
let offen = 0;
export const offeneAnfragen = () => offen;

export function kernSetzen(roh: KernV2) {
  kern = {
    anfrage(art, daten, optionen) {
      offen++;
      return roh.anfrage(art, daten, optionen).finally(() => {
        offen--;
      });
    },
  };
  kernBereit.value = true;
}
export function k(): KernV2 {
  if (!kern) throw new Error("Kern noch nicht bereit");
  return kern;
}

// Bestätigte Shapes sichern (fwkern schreibt sie ins Sitzungs-Journal → nach einem Absturz unter denselben
// Handles zurück). Jeder Zustand, der einmal aktuell war, wird gesichert – so funktioniert auch Undo danach.
const gesichert = new Set<Handle>();
function sichern() {
  if (!kern) return;
  const neu = handlesVon(verlauf.zustand.szene).filter((h) => !gesichert.has(h));
  if (!neu.length) return;
  for (const h of neu) gesichert.add(h);
  kern.anfrage("sichern", { handles: neu }).catch(() => {
    for (const h of neu) gesichert.delete(h);
  });
}

// ── Herkunft der Schritte und Schritt-Ereignisse (F12 B3/B5) ─────────────────────────────────────────────
// Wer einen Schritt macht: Befehle tragen ihre Quelle (Rahmen, unten bei rahmenEinrichten), die Fernsteuerung setzt
// sie für ihre direkten Änderungen mit mitHerkunft (Auswahl, Objekt ändern, Verlauf …); alles andere ist Louis.
export type { Herkunft, Marke, SchrittQuelle };
let herkunftJetzt: Herkunft | null = null;
export function mitHerkunft<T>(h: Herkunft, f: () => T): T {
  const alt = herkunftJetzt;
  herkunftJetzt = h;
  try {
    return f();
  } finally {
    herkunftJetzt = alt;
  }
}
const herkunft = (): Herkunft => herkunftJetzt ?? { quelle: "nutzer" };
// Welcher Fern-Client gerade ändert – meldet die Fernsteuerung (verteiler: fernBelegt); für Schritte von Fernbefehlen
let fernClient: () => string | undefined = () => undefined;
export const fernClientMelden = (f: () => string | undefined): void => void (fernClient = f);

// Jede Zustandsänderung als Ereignis (Fern: Ringpuffer für szene.lesen {seit}, ereignisse.warten). `name`: der
// Schritt bzw. bei Undo/Redo der zurückgenommene/wiederholte.
export interface SchrittEreignis {
  art: "schritt" | "rueckgaengig" | "wiederholen" | "laden" | "zuruecksetzen";
  name: string;
  quelle: SchrittQuelle;
  client?: string;
  stand: number;
  zustand: Zustand;
  zeit: number;
}
const schrittHoerer = new Set<(e: SchrittEreignis) => void>();
export function beiSchritt(f: (e: SchrittEreignis) => void): () => void {
  schrittHoerer.add(f);
  return () => void schrittHoerer.delete(f);
}

function spiegeln(e?: { art: SchrittEreignis["art"]; name: string } & Herkunft) {
  const geaendert = zustand.peek() !== verlauf.zustand;
  batch(() => {
    if (geaendert) stand.value++;
    zustand.value = verlauf.zustand;
    kannZurueck.value = verlauf.kannZurueck;
    kannVor.value = verlauf.kannVor;
    schrittName.value = { zurueck: verlauf.naechsterZurueck, vor: verlauf.naechsterVor };
    verlaufStand.value = verlauf.schritte();
  });
  verlauf.standMerken(stand.peek());
  if (geaendert && e) {
    const ereignis: SchrittEreignis = { ...e, stand: stand.peek(), zustand: verlauf.zustand, zeit: Date.now() };
    for (const f of schrittHoerer) {
      try {
        f(ereignis);
      } catch {
        /* Beobachter dürfen die Änderung nie stören */
      }
    }
  }
  sichern();
  aufraeumenPlanen();
}

// Konstruktionsebenen nachführen (F11 A2): die Quelle (Kern-Info je Handle) und die zuletzt abgeleitete Lage liefert
// app/ebenen.ts (ebenenStarten); ohne sie leiten Ebenen nur aus den Bezugsrahmen der Erzeuger ab
let ebenenHilfe: NachfuehrHilfe | null = null;
export const ebenenHilfeSetzen = (h: NachfuehrHilfe | null) => void (ebenenHilfe = h);

// `ersetzen`: den aktuellen Verlaufsschritt ersetzen statt einen neuen anzulegen (Verlauf.ersetzen, Gr2) – der
// Rahmen nutzt es nur für den letzten eigenen Schritt eines Laufs (Kontext.uebernehmen {ersetzen})
// Jeder Schritt mit geänderter Szene: die Konstruktionsebenen folgen ihrem Bezug (F11 A2, szene/ebenen.ts) – neu
// abgeleitet, Rolle des Erzeugers oder verwaist (eingefroren, Hinweis) – im selben Schritt, Undo stellt den Bezug wieder
// her. Bezug ist der aktuelle Stand (auch bei `ersetzen`: auf ihm hat der Befehl aufgesetzt).
// Objekt-Sperre (szene/sperre.ts): kein Schritt löscht oder bewegt ein gesperrtes Objekt (wirft GesperrtFehler, nichts
// ändert sich); entsperrt wird nur innerhalb von mitEntsperren (Louis: Schloss, Kontextmenü, Befehl)
let entsperren = 0;
export function mitEntsperren<T>(f: () => T): T {
  entsperren++;
  try {
    return f();
  } finally {
    entsperren--;
  }
}
// Louis' ausdrückliches Zurück auf einen alten Stand („bis hier zurück“, „Alles zurück“ der Live-Leiste) ist wie Rückgängig:
// es stellt den Stand samt seinen Sperren her, der Wächter prüft dann nicht
let umgehen = 0;
export function mitSperreUmgehen<T>(f: () => T): T {
  umgehen++;
  try {
    return f();
  } finally {
    umgehen--;
  }
}
export function uebernehmen(name: string, neu: Zustand, nurAuswahl = false, o: { ersetzen?: boolean } = {}) {
  if (neu.szene !== verlauf.zustand.szene) {
    const e = ebenenNachfuehren(verlauf.zustand.szene, neu.szene, ebenenHilfe ?? OHNE_ANZEIGE);
    if (e.szene !== neu.szene) neu = { szene: e.szene, auswahl: auswahlBereinigen(e.szene, neu.auswahl) };
    // Sperre auf dem endgültigen Stand: auch eine gesperrte Ebene/Skizze, die ihrem Bezug folgen würde, bewegt sich nicht
    const gesichert = umgehen > 0 ? neu.szene : sperreAnwenden(verlauf.zustand.szene, neu.szene, entsperren > 0);
    if (gesichert !== neu.szene) neu = { ...neu, szene: gesichert };
    if (e.hinweise.length) meldung.value = { text: e.hinweise.join(" · "), art: "info" };
  }
  const h = herkunft();
  const meta = { quelle: h.quelle, ...(h.client !== undefined && { client: h.client }), zeit: Date.now() };
  if (o.ersetzen) verlauf.ersetzen(name, neu, meta);
  else verlauf.ausfuehren(name, neu, nurAuswahl, meta);
  spiegeln({ art: "schritt", name, ...h });
}

// true, wenn es einen Schritt gab (Fern: verlauf.rueckgaengig zählt die ausgeführten)
export function rueckgaengig(): boolean {
  abbrechen();
  const name = verlauf.naechsterZurueck ?? "";
  if (!verlauf.rueckgaengig()) return false;
  spiegeln({ art: "rueckgaengig", name, ...herkunft() });
  return true;
}

// Befehls-Undo für Befehle mit einem Schritt je Klick (F11 B5 Trimmen): den letzten Schritt zurücknehmen, ohne den
// laufenden Befehl abzubrechen. Der Befehl ruft es nur für einen eigenen Schritt auf.
export function rueckgaengigImBefehl(): boolean {
  const name = verlauf.naechsterZurueck ?? "";
  if (!verlauf.rueckgaengig()) return false;
  spiegeln({ art: "rueckgaengig", name, ...herkunft() });
  return true;
}

export function wiederholen(): boolean {
  abbrechen();
  const name = verlauf.naechsterVor ?? "";
  if (!verlauf.wiederholen()) return false;
  spiegeln({ art: "wiederholen", name, ...herkunft() });
  return true;
}

// Zurückspulen (F14): in einem Zug zum Schritt `index` von verlaufStand.liste – wie Strg+Z, auch für einen laufenden
// Befehl (er wird abgebrochen, samt Vorschau). Weiterarbeiten danach verwirft die späteren Schritte (Verlauf.ausfuehren).
// true, wenn der Stand wechselte.
export function zurueckspulen(index: number): boolean {
  abbrechen();
  if (!verlauf.springen(index)) return false;
  spiegeln({ art: "zuruecksetzen", name: "Zurückspulen", ...herkunft() }); // Ereignis wie die Marken-Rücksetzung (F12)
  return true;
}

export function neu() {
  laden(leererZustand());
}

// Neuer Anfang mit diesem Zustand (Projekt öffnen): Verlauf beginnt leer – oder mit dem Verlauf aus der Datei
// (F12 B3, szene/verlauf-datei.ts), dessen jetziger Eintrag dann genau dieser Zustand ist
export function laden(z: Zustand) {
  abbrechen();
  if (schnitt.peek().an) schnitt.value = { an: false, z: schnitt.peek().z }; // Schnittregler: Neu/Öffnen setzt zurück (F14)
  const g = verlaufAusDatei(z.szene);
  if (g) {
    const eintraege = [...g.eintraege];
    eintraege[g.aktuell] = { ...eintraege[g.aktuell]!, zustand: z };
    verlauf = Verlauf.ausEintraegen(eintraege, g.aktuell);
    if (g.hinweis) meldung.value = { text: g.hinweis, art: "info" };
  } else verlauf = new Verlauf(z);
  spiegeln({ art: "laden", name: "Laden", ...herkunft() });
}

// ── Verlauf lesen, Marken (F12 B3/B4) ───────────────────────────────────────────────────────────────────

export const verlaufEintraege = (): { eintraege: readonly Eintrag[]; aktuell: number } => verlauf.eintraege();
// Für den Verlauf im Projekt: nur, wenn z gerade der jetzige Zustand ist (sonst gehört der Verlauf nicht dazu)
export const verlaufZu = (z: Zustand): { eintraege: readonly Eintrag[]; aktuell: number } | null => (z === verlauf.zustand ? verlauf.eintraege() : null);
export const markeSetzen = (o: { name?: string; dauerMs?: number } = {}): Marke => verlauf.markeSetzen(o);
export const markeHolen = (id: string): Marke | null => verlauf.marke(id) ?? null;
export const markeLoesen = (m: Marke | string): void => verlauf.markeLoesen(m);
// Einträge nach der Marke bis jetzt (null: Marke liegt nicht mehr auf dem Weg, z. B. Louis hat davor zurückgenommen)
export const schritteSeitMarke = (m: Marke): readonly Eintrag[] | null => verlauf.seitMarke(m);
// Genau zurück zur Marke (Zustand, Undo/Redo). Der Aufrufer stellt sicher, dass kein Befehl läuft.
export function zurMarke(m: Marke): boolean {
  if (!verlauf.zuruecksetzen(m)) return false;
  spiegeln({ art: "zuruecksetzen", name: m.name ?? "Zurück zur Marke", ...herkunft() });
  return true;
}
// Die Schritte seit der Marke zu einem Eintrag (Stapel); der Zustand bleibt, nur der Verlauf ändert sich
export function markeZusammenfassen(m: Marke, name: string): boolean {
  const h = herkunft();
  if (!verlauf.zusammenfassen(m, name, { quelle: h.quelle, ...(h.client !== undefined && { client: h.client }), zeit: Date.now(), stand: stand.peek() })) return false;
  spiegeln();
  return true;
}

export function regionenBelegen(hs: Iterable<number>) {
  regionenHandles.clear();
  for (const h of hs) regionenHandles.add(h);
}

// Was das Aufräumen behält: Verlauf (samt Marken und Teilschritten), Vorschau-Handles laufender Befehle, Regionen
export const lebendeHandles = () => verlauf.lebendeHandles([...belegteHandles(), ...regionenHandles]);

// Kern-Aufräumen: alles, was weder Verlauf noch laufender Befehl noch Regionen-Cache kennt, darf weg.
// Nur wenn keine Anfrage offen ist und kein Befehl läuft – der Kern arbeitet streng der Reihe nach, also kennt
// die Oberfläche dann jedes existierende Handle; später gesendete Anfragen laufen erst nach dem Aufräumen.
let geplant = false;
export function aufraeumenPlanen() {
  if (geplant || !kern) return;
  geplant = true;
  const versuch = () => {
    if (offen > 0 || aktiv.peek()) return void setTimeout(versuch, 50);
    geplant = false;
    kern!.anfrage("aufraeumen", { lebend: lebendeHandles() }).catch(() => {
      /* Aufräumen ist Pflege, kein Fehlerfall für den Nutzer */
    });
  };
  queueMicrotask(versuch);
}

// Ende eines Befehls (auch Abbruch): seine Vorschau-Handles sind frei
effect(() => {
  if (!aktiv.value) aufraeumenPlanen();
});

// Schritte eines Befehls tragen seine Quelle (F12 B3): ein Fernbefehl mit dem Client, der ihn gerade bedient
const befehlsHerkunft = (): Herkunft => {
  if (aktiv.peek()?.quelle !== "fern") return { quelle: "nutzer" };
  const client = fernClient();
  return { quelle: "fern", ...(client !== undefined && { client }) };
};
rahmenEinrichten({ kern: k, zustand: () => verlauf.zustand, uebernehmen: (n, z, o) => mitHerkunft(befehlsHerkunft(), () => uebernehmen(n, z, false, o)) });
eigentumEinrichten(() => verlauf.lebendeHandles(regionenHandles)); // Handle-Eigentum §1.3 Nr. 15 (G5 sicherFreigeben): Szene ∪ Verlauf ∪ Regionen, ohne Belegtes
