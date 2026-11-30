// Befehls-Rahmen (nach dem Vorbild von Plasticity): Ein Befehl ist eine async-Funktion mit Kontext.
// Er wartet auf Eingaben (Punkt in der Ansicht, Auswahl, getippte Zahlen), zeigt Vorschauen und übernimmt am
// Ende genau einen Schritt in den Verlauf. Abbrechen (Escape, neuer Befehl) wirft `Abbruch` in den wartenden
// Befehl; alles, was er belegt hat (Vorschau-Handles, Gizmos, Hilfslinien), räumt der Rahmen weg.
//
// Die Ansicht und die Befehlsleiste erfüllen die `anforderung` (Signal) – so bleibt der Rahmen ohne DOM testbar.
//
// Erweiterung für Bohrung und Fernsteuerung (alles additiv): Optionsgruppen mit
// Zyklustasten, Zusatzinfo, Fang-Filter, Herkunft (Nutzer/Fern), Ablehnung einer Antwort ohne Befehlsende,
// ein Laufergebnis aus `starten` und ereignisgesteuertes Warten auf die nächste Anforderung für Skripte.
//
// Rahmen-Kern (alles additiv – vorhandene Befehle laufen unverändert):
// - Feldarten zahl/text/schalter/regler/datei, Ort Leiste/Seite, Abschnitte, min/max/schritt, Profilwerte.
// - Antworten { art: "feld" } (ein Feld geändert, ohne Enter) und { art: "text" } (Enter im Textfeld der Leiste).
// - Prüfung gegen die Felder (antwortPruefen/feldAntwort, eine Logik für Oberfläche und Fern-Kurzschrift): bekanntes
//   Feld, passende Art, min/max – sonst kommt die Antwort nicht an, die Frage zeigt den Grund.
// - Gleichheitsregel: Enter mit unveränderten Werten = fertig – in antworten(), also für den Nutzer;
//   Skripte sagen „fertig“ ausdrücklich (ein „breite=40“ bei schon 40 beendet so nie still den Befehl).
// - Befehls-Undo: `rueckgaengig` nennt die Option, die Strg+Z im Befehl auslöst.
// - Greifen-Teile: Kontext.parameter, uebernehmen {ersetzen}, getippt/eingabe,
//   feldSchluessel, Befehl.intern, Anforderung zug/zugEbene/fangOhne/raster/feldStart, Punkt roh/fein/frei und die
//   Hook-Typen der Ansicht (Kontextmenü, Doppelklick, Verbund).

import { signal } from "@preact/signals";
import type { Ebene, Handle, KernV2, Vec3 } from "../kern2/protokoll.ts";
import type { Auswahl, Zustand } from "../szene/szene.ts";
import { sperrePruefen } from "../szene/sperre.ts";
import { FUNKTIONEN } from "../rezepte/ausdruck.ts";
import { befehl, normal } from "./register.ts";
import { normieren, STANDARD } from "./tasten.ts";
import { deutsch, komma, tr } from "../sprache/sprache.ts";

// Wer einen Befehl bedient: die Oberfläche oder die Fernsteuerung (Terminal/MCP)
export type Quelle = "nutzer" | "fern";

// `grund` sagt, wer abgebrochen hat: „nutzer“ (Esc, Knopf), „neuer_befehl“, „fern“, „client“, „zeitlimit“ …
// Der Rahmen bricht mit einem Abbruch als AbortSignal-Grund ab – so wirft auch `signal.throwIfAborted()` ihn.
export class Abbruch extends Error {
  readonly grund: string;
  constructor(grund = "nutzer") {
    super("abgebrochen");
    this.grund = grund;
  }
}

// naechsteAnforderung mit Zeitlimit: Skripte sollen nicht ewig hängen, wenn ein Befehl rechnet oder klemmt
export class Zeitlimit extends Error {
  readonly code = "zeitlimit";
  constructor(ms: number) {
    super(tr`Keine neue Anforderung nach ${ms} ms`);
  }
}

// Feldarten. Ohne `art` ist ein Feld eine Zahl wie bisher. Wie ein Feld antwortet:
//   zahl      in der Leiste: Enter schickt alle Zahlenfelder der Leiste als { art: "werte" } (wie bisher);
//             auf der Seite (ort „seite“): Enter im Feld schickt { art: "feld" } nur für dieses Feld
//   text      im ersten Textfeld der Leiste: Enter schickt { art: "text" } (Text-Antwort); sonst { art: "feld" }
//   regler    Zahl mit min/max/schritt als Schieber – jede Änderung antwortet sofort mit { art: "feld" } (ohne Enter)
//   schalter  an/aus – Umschalten antwortet sofort mit { art: "feld", wert: true | false }
//   datei     Pfad (Schrift, Bild …) – die Wahl antwortet sofort mit { art: "feld", wert: Pfad }
// Der Befehl übernimmt eine Feld-Antwort in seinen Zustand und fragt neu (die Vorschau folgt); fertig wird er
// mit Enter (fertig bzw. Gleichheitsregel).
// Zusage des Rahmens (antworten() für die Oberfläche, die Fern-Auslegung für Skripte, beide über feldAntwort): ein
// Befehl bekommt Zahlenfelder der Leiste nur als „werte“, das Textfeld der Leiste nur als „text“ und alle anderen
// Felder nur als „feld“ mit der Feld-Id – und nur Werte der passenden Art innerhalb von min/max.
export type FeldArt = "zahl" | "text" | "schalter" | "regler" | "datei";
export type FeldWert = number | string | boolean;

// Ein Eingabefeld der Befehlsleiste / des Maß-HUDs. Werte als Text, damit Ausdrücke („40/2“, „2,5“) gehen.
export interface Feld {
  name: string; // „Breite“
  einheit?: "mm" | "°" | "×";
  wert?: number; // zahl/regler: Vorgabe bzw. aktueller Wert aus der Mausbewegung (Gleichheitsregel)
  leer?: number; // gilt, wenn das Feld leer bleibt (z. B. 0 beim Verschieben: nur Y tippen geht)
  platzhalter?: string; // grauer Text im leeren Feld, z. B. „durch“ bei der Bohrtiefe
  // ── Rahmen-Kern, alles optional ──
  id?: string; // Schlüssel für { art: "feld" } und die Fern-Kurzschrift „id=wert“; fehlt = name
  art?: FeldArt; // fehlt = „zahl“
  text?: string; // text/datei: aktueller Text bzw. Pfad (Gleichheitsregel beim Textfeld der Leiste)
  an?: boolean; // schalter: aktueller Zustand
  ort?: "leiste" | "seite"; // Befehlsleiste (Vorgabe) oder rechte Spalte (Panel)
  abschnitt?: string; // Überschrift im Panel, z. B. „Maße“, „Deckel“
  min?: number; // zahl/regler: kleinster erlaubter Wert
  max?: number; // zahl/regler: größter erlaubter Wert
  schritt?: number; // zahl/regler: Raster des Schiebers bzw. der Pfeiltasten
  // 0.8.6: fester Startwert des Parameters (daten/startwerte.ts) – die Oberfläche zeigt „◇ Startwert 0,2“, ein
  // Klick darauf setzt das Feld zurück (früher `profilwert`)
  startwert?: number;
  endungen?: string[]; // datei: erlaubte Endungen („.ttf“, „.otf“ …), fehlt = alle
  dialog?: { titel: string; endungen: string[] }; // datei: Knopf „Wählen …“ im Panel (Dialog nur für Bilder und SVG)
  // Nur Oberfläche: „Geführt“ zeigt das Feld erst unter „Mehr“; die übrigen Anordnungen wie bisher. Gilt nur für Felder
  // der rechten Spalte (ort: "seite") – Zahlenfelder der Leiste klappt die Befehlsleiste nicht ein, weil tastatur.ts
  // die getippten Werte der Reihe nach aus den sichtbaren Feldern der Leiste liest.
  erweitert?: true;
}

export interface Punkt {
  p: Vec3; // Weltkoordinaten (nach Fang)
  fang?: string; // „Ecke“, „Mitte“, „Zentrum“, „Schnitt“, „Kante“, „Fläche“, „Hilfslinie“, „Raster“
  objekt?: string; // getroffenes Objekt
  tag?: number; // getroffene Fläche/Kante
  normale?: Vec3; // Flächennormale am Treffer
  // Greifen, nur Oberfläche – Skripte geben fertige Punkte
  roh?: Vec3; // Punkt vor Fang und Raster (Feinmodus rechnet damit ohne Sprung weiter)
  fein?: boolean; // Umschalt gehalten: 1/10 der Mausstrecke
  frei?: boolean; // Strg gehalten: Fang und Raster aus
  // Nur Oberfläche: woraus der Fang kam (die Skizze leitet daraus Bedingungen ab), Tooltip-Text
  // („Mitte · Kante von ‚Platte‘“) und – bei Bewegungen – die Fensterkoordinaten des Zeigers (Drehen: Bildwinkel)
  quelle?: PunktQuelle;
  fangText?: string;
  bildschirm?: { x: number; y: number };
}

// Herkunft eines gefangenen Punkts: Punkt/Kante/Fläche eines Objekts oder eine Hilfslinie; Schnitt = Kante mit
// `zweites`. `element` gehört den Skizzen.
export interface PunktQuelle {
  objekt?: string;
  art: "punkt" | "kante" | "flaeche" | "hilfslinie";
  tag?: number;
  element?: number;
  zweites?: { objekt: string; tag?: number; element?: number };
  richtung?: Vec3;
  von?: Vec3; // Hilfslinie: ihr Ursprung (Merkpunkt bzw. voriger Punkt) – Skizzen leiten daraus waagrecht-/senkrechtPunkte ab
  // Schnitt zweier Hilfslinien: die zweite (beide werden zu Bedingungen); Hilfslinie × Kante trägt `von` der Linie
  zweiteLinie?: { von: Vec3; richtung: Vec3 };
}

// Eine Option als Knopf, wahlweise mit Taste (normiert wie in tasten.ts: „a“, „Umschalt+m“, „Rücktaste“)
export interface WahlOption {
  wert: string; // kommt als Antwort zurück
  name: string; // Beschriftung
  taste?: string;
  an?: boolean; // gerade gewählt
  hinweis?: string; // Erklärung (Tooltip), z. B. „Herstellerwert, keine Norm“
  // Sichtbar, aber nicht wählbar (z. B. M2 als Einschmelzmutter). Der Zyklus springt darüber; eine direkte
  // Taste oder ein Klick kommt trotzdem an, damit der Befehl sagen kann, warum es nicht geht.
  gesperrt?: boolean;
}

// Optionen, von denen genau eine gilt (Größe M2…M8, Typ, Passung). Die Gruppen-Taste schaltet weiter,
// Umschalt+Taste zurück; die Antwort trägt die Gruppe: { art: "wahl", gruppe: id, wert }.
export interface WahlGruppe {
  id: string;
  name: string;
  optionen: WahlOption[];
  taste?: string;
  kompakt?: boolean; // nur die gewählte Option als Knopf mit Ausklappliste (lange Listen)
  ort?: "leiste" | "seite"; // Befehlsleiste (Vorgabe) oder rechte Spalte (Nebensachen)
  abschnitt?: string; // Überschrift im Panel (nur ort: "seite"), wie Feld.abschnitt – ReglerPanel.tsx ordnet die Gruppe dort ein
  liste?: boolean; // 1.1: Optionen untereinander mit langen Namen (Befundliste der Kollisionsprüfung), nur ort: "seite"
  erweitert?: true; // nur Oberfläche, wie Feld.erweitert: in „Geführt“ erst unter „Mehr“ (Leiste und rechte Spalte)
}

// Zusatzinfo als Name/Wert-Zeile (errechnete Maße mit Norm-Quelle); ohne Namen eine freie Zeile
export interface InfoZeile {
  name?: string;
  wert: string;
}

export type Antwort =
  | { art: "punkt"; punkt: Punkt }
  | { art: "werte"; werte: number[] } // Zahlenfelder der Leiste, getippt und mit Enter bestätigt
  | { art: "fertig" } // Enter ohne Eingabe (z. B. Polylinie beenden)
  | { art: "achse"; achse: "x" | "y" | "z" } // x/y/z gedrückt (nur wenn `achsen`)
  | { art: "wahl"; wert: string; gruppe?: string } // Option aus `wahl` (ohne gruppe) oder aus einer Gruppe
  // ein Feld geändert, ohne Enter (Regler, Schalter, Datei, Felder der Seite). `feld` = Feld.id ?? Feld.name;
  // der Wert passt zur Art (Zahl, Text/Pfad, true/false). Die Frage endet damit, der Befehl fragt neu.
  | { art: "feld"; feld: string; wert: FeldWert }
  | { art: "text"; text: string } // Enter im Textfeld der Leiste (Text-Antwort)
  // Trimmen per Ziehen: ein Strich mit gedrückter Maus – die Zeigerpunkte des Zugs in ihrer Reihenfolge
  // `klicks` setzt der Befehl: dieselbe Wirkung als Klicks nacheinander (Rezepte schreiben den Strich so auf)
  | { art: "strich"; punkte: Punkt[]; klicks?: Punkt[] };

export interface Anforderung {
  hinweis: string; // Hinweiszeile: was der Nutzer jetzt tun soll
  punkt: boolean; // Klick in die Ansicht beantwortet sie
  felder: Feld[]; // Eingabefelder (leer = keine); Zahlenfelder der Leiste beantworten sie mit Enter („werte“)
  fertigErlaubt: boolean; // Enter ohne Eingabe beantwortet sie
  basis?: Vec3; // Bezugspunkt für Gummiband/Fang (z. B. erste Ecke)
  // Ziehen entlang einer Achse (Höhe beim Hochziehen): die Ansicht liefert den Punkt auf dieser Geraden
  achse?: { ursprung: Vec3; richtung: Vec3 };
  achsen?: boolean; // x/y/z beantworten die Anforderung (Achsensperre beim Verschieben)
  wahl?: (WahlOption & { taste: string })[]; // Optionen als Knöpfe + Taste (flache Form, bleibt gültig)
  gruppen?: WahlGruppe[]; // Optionsgruppen, je Gruppe genau eine `an`
  info?: string | InfoZeile[]; // Zusatz unter dem Hinweis bzw. rechts; einheitlich lesen mit infoZeilen()
  fang?: string[]; // erlaubte Fangarten (Werte von Punkt.fang, z. B. ["Zentrum"]); fehlt = alle
  // Ebene, in der ein Zeichenbefehl zeichnet – Raster in ihren Koordinaten (relativ zu ihrem Ursprung),
  // Hilfslinien entlang ihrer u/v. Fehlt: Raster auf der getroffenen Ebene, Hilfslinien entlang Welt-X/Y/Z
  zeichenEbene?: Ebene;
  // false = keine Hilfslinien durch die Basis (Gegenecke eines Rechtecks: auf der Linie hätte es keine Fläche)
  basisHilfslinien?: boolean;
  quelle?: Quelle; // setzt der Rahmen: wer den Befehl gestartet hat
  // Setzt der Rahmen (k.ablehnen): die letzte Antwort passte nicht, die Frage gilt weiter
  abgelehnt?: { grund: string };
  // Befehls-Undo: Wert einer Option aus `wahl`, die Strg+Z während dieser Frage auslöst (z. B.
  // „zurueck“ = letztes Loch weg) – statt den Befehl abzubrechen und den vorigen Szenen-Schritt zurückzunehmen.
  // Die Tastatur fragt rueckgaengigAntwort(); fehlt es, bleibt Strg+Z wie bisher.
  rueckgaengig?: string;
  // ── Greifen, nur Oberfläche – nicht im Fern-Abbild ──
  schritt?: { nummer: number; von: number }; // „Schritt 1 von 2“ vor dem Hinweis
  okText?: string; // Beschriftung des OK-Knopfs („Loch bohren“); fehlt = „OK“ (Leiste) bzw. „Anwenden“ (Karte)
  zug?: boolean; // Maus gedrückt: Loslassen beantwortet die Frage (Ziehen)
  zugEbene?: Ebene; // die Ansicht liefert Punkte auf dieser Ebene (Ziehen in der Ebene)
  fangOhne?: string[]; // gezogene Objekte: kein Selbsttreffer, kein Fang auf die eigenen alten Ecken
  raster?: "absolut" | "relativ"; // relativ: basis + round((p − basis)/r)·r
  feldStart?: () => number; // Feld, in das die erste getippte Ziffer springt (dominante Achse); fehlt = 0
  beiBewegung?: (p: Punkt) => void; // Vorschau während die Maus sich bewegt
  beiEingabe?: (werte: (number | null)[]) => void; // Vorschau während getippt wird
  // Nur Oberfläche: Ziehen mit gedrückter Maus ist hier ein Strich statt eines Klicks. Die Ansicht meldet die
  // Punkte des Strichs bisher (Vorschau) und beantwortet beim Loslassen mit { art: "strich" }; Esc, Rechtsklick und
  // ein verlorener Zeiger verwerfen nur den Strich (leere Liste an `strich`), die Frage gilt weiter.
  strich?: (punkte: readonly Punkt[]) => void;
  beantworten(a: Antwort): void;
}

export interface Kontext {
  readonly kern: KernV2;
  readonly signal: AbortSignal;
  readonly quelle: Quelle; // z. B. keine Dateidialoge, wenn die Fernsteuerung bedient
  // Was der Starter mitgibt (starten(id, { parameter })): z. B. Ziehen {ids, basis}, Erzeuger bearbeiten/setzen.
  // Ohne: undefined. Der Befehl prüft es selbst.
  readonly parameter: unknown;
  daten?(d: Record<string, unknown>): void;
  // Fern: Startwerte aus den festen Standards („standard“) oder den zuletzt benutzten („zuletzt“); sonst undefined
  readonly vorgaben?: "standard" | "zuletzt";
  zustand(): Zustand;
  // `ersetzen`: ersetzt den letzten eigenen Schritt dieses Laufs (ein Undo-Schritt, z. B. Duplizieren + Verschieben).
  // Hat der Lauf noch keinen Schritt, wird es ein neuer – ein Befehl schluckt nie den Schritt eines anderen.
  uebernehmen(name: string, neu: Zustand, o?: { ersetzen?: boolean }): void;
  // Wartet auf eine Eingabe; wirft Abbruch, wenn der Befehl abgebrochen wird. Nur Oberfläche: `o.danach` nennt die
  // Zahlenfelder, nach denen der Befehl gleich danach fragt (Quader: nach Breite und Tiefe die „Höhe“) – mehr Maße im
  // letzten Feld, als Felder da sind („40 20 15“), gehen dann der Reihe nach an die nächste Frage (folgeFelder).
  frage(a: Omit<Anforderung, "beantworten">, o?: { danach?: string[] }): Promise<Antwort>;
  // Die Antwort passt nicht (Klick neben den Körper …): die offene Frage – sonst die nächste – bekommt
  // `abgelehnt`. Der Befehl läuft weiter. Bewusst keine Fehler-Meldung: Skripte sehen die Ablehnung an der
  // Anforderung (Fern: antwort_passt_nicht) statt still ein Loch zu wenig zu bohren.
  ablehnen(grund: string): void;
  // Die Ablehnung gilt nicht mehr (die Eingabe ist wieder gültig): die offene Frage – sonst die nächste – zeigt keinen
  // Grund mehr. Mit `grund` nur, wenn genau dieser Grund dasteht. Optional: Kontexte, die einen Lauf nachbauen, haben es
  // nicht.
  ablehnungZuruecknehmen?(grund?: string): void;
  // Handle, das gerade nur der Befehl kennt (Vorschau) – Aufräumen darf es nicht freigeben
  belegen(h: Handle): void;
  freigeben(h: Handle): void;
  // Aufräumarbeit beim Ende (fertig oder abgebrochen), in umgekehrter Reihenfolge
  amEnde(f: () => void): void;
}

export type Ausfuehrung = (k: Kontext) => Promise<void>;

// Ergebnis von starten(). „fertig“ heißt nur: normal beendet – ob sich etwas geändert hat, sagen `schritte`.
// „ueberholt“: ein jüngerer Start kam dazwischen, bevor dieser überhaupt lief.
export interface LaufErgebnis {
  status: "fertig" | "abgebrochen" | "fehler" | "ueberholt";
  meldung?: string; // Fehlertext bzw. „kommt in einem späteren Schritt“
  grund?: string; // bei „abgebrochen“: Abbruch.grund
  code?: string; // bei „fehler“: Code des Fehlers (Kern-Fehler) oder „nicht_gebaut“/„unbekannt“
  daten?: Record<string, unknown>;
  schritte?: string[]; // Namen der übernommenen Verlaufsschritte
  abgelehnt?: { grund: string }; // Ablehnung, nach der keine Frage mehr kam
}

// ── Zustand des Rahmens (für Oberfläche und Ansicht) ──────────────────────
export const aktiv = signal<{ id: string; name: string; quelle: Quelle } | null>(null);
export const anforderung = signal<Anforderung | null>(null);
export const zuletzt = signal<string[]>([]); // zuletzt ausgeführte Befehle, neueste zuerst (ohne interne)
// `punkt`: Weltpunkt, den die Ansicht als Hilfspunkt zeigt, solange die Meldung steht (z. B. Scharnier-Anschlag).
// „warnung“: etwas ist anders als verlangt, aber gegangen (z. B. Zeichenebene angehoben) – die Fernsteuerung
// meldete sie vor Fern-Protokoll 2 als „info“
// `fluechtig` (1.1): Fortschritt eines laufenden Befehls – steht nur in der Meldungszeile, nicht im Meldungs-Log und
// nicht als Ereignis der Fernsteuerung (die bekommt ihn als $/fortschritt); sonst verdrängte er dort alles andere
export const meldung = signal<{ text: string; art: "info" | "warnung" | "fehler"; punkt?: Vec3; fluechtig?: true } | null>(null);
// Eine Meldung gilt bis zum nächsten Arbeitsschritt: der Start eines Befehls (auch Ziehen, Fern) und Esc räumen sie ab,
// das Ende ihres eigenen Befehls nicht. Infos gehen zusätzlich nach kurzer Zeit; Fehler und Warnungen bleiben lesbar,
// bis man weiterarbeitet (oder sie wegklickt). Dauer in ms, null = bis zum nächsten Schritt.
export const MELDUNG_DAUER: Readonly<Record<"info" | "warnung" | "fehler", number | null>> = { info: 4000, warnung: null, fehler: null };
export function meldungAufraeumen() {
  if (meldung.peek()) meldung.value = null;
}
// Getipptes in den Feldern der offenen Frage: `eingabe` = die Zahlen wie bei beiEingabe (für das Maß-HUD),
// `getippt` = mindestens ein Feld hat eine Zahl → Loslassen beim Ziehen wartet auf Enter. Gesetzt über die Hülle
// um beiEingabe (jede Frage hat sie), zurück bei einer Frage mit neuem feldSchluessel und am Befehlsende.
export const getippt = signal(false);
export const eingabe = signal<(number | null)[]>([]);

export interface Umgebung {
  kern: () => KernV2;
  zustand: () => Zustand;
  // `ersetzen`: den aktuellen Verlaufsschritt ersetzen statt einen neuen anzulegen (Verlauf.ersetzen)
  uebernehmen: (name: string, neu: Zustand, o?: { ersetzen?: boolean }) => void;
}
let umgebung: Umgebung | null = null;
export function rahmenEinrichten(u: Umgebung) {
  umgebung = u;
}
// Kann ein Befehl jetzt starten? Solange die Umgebung noch keinen Kern liefert (kurz nach dem Start der App), nicht.
export function kernDa(): boolean {
  try {
    return !!umgebung?.kern();
  } catch {
    return false;
  }
}

// Bevor der Befehl eines Nutzers ein Ergebnis übernimmt, darf ein Haken fragen – z. B. ob eine Direkt-
// bearbeitung an einem Rezept-Teil als Schritt ins Rezept gehört. Der Haken gibt null (nichts zu fragen, sofort
// übernehmen) oder ein Versprechen: „uebernehmen“ übernimmt wie sonst, „verwerfen“ übernimmt nichts (der Haken hat sich
// selbst darum gekümmert, auch erst nach dem Ende des Befehls: nachBefehl). Gefragt wird mit k.frage – die Leiste zeigt
// die Optionen wie bei jedem Befehl; Esc bricht den Befehl ab, dann wird nichts übernommen.
export interface UebernahmeInfo {
  befehl: { id: string; name: string };
  schritt: string; // Name des Verlaufsschritts, der übernommen würde
  vorher: Zustand;
  neu: Zustand;
  startAuswahl: Auswahl; // die Auswahl beim Start des Befehls
  antworten: readonly Antwort[]; // alles, was der Nutzer dem Befehl bis hierher geantwortet hat
  parameter: unknown;
  frage(a: Omit<Anforderung, "beantworten">): Promise<Antwort>;
  nachBefehl(f: () => void): void; // läuft, wenn der Befehl zu Ende ist (aktiv ist dann frei)
}
export type UebernahmeEntscheid = "uebernehmen" | "verwerfen";
let uebernahmeHaken: ((i: UebernahmeInfo) => Promise<UebernahmeEntscheid> | null) | null = null;
export const uebernahmeHakenSetzen = (f: typeof uebernahmeHaken): void => void (uebernahmeHaken = f);

const belegt = new Set<Handle>();
export const belegteHandles = () => [...belegt];

// feldSchluessel der zuletzt gezeigten Frage – ändert er sich, gilt Getipptes nicht mehr (getippt/eingabe)
let eingabeSchluessel = "";
function eingabeLeeren() {
  if (getippt.peek()) getippt.value = false;
  if (eingabe.peek().length) eingabe.value = [];
}

// Ein Aufruf von starten(), vom Aufruf an (auch während er noch auf das Aufräumen des vorigen wartet)
interface Lauf {
  readonly nummer: number;
  readonly quelle: Quelle;
  beendet: boolean;
  ende: Promise<LaufErgebnis>;
}
const herkunft = new WeakMap<Anforderung, Lauf>(); // zu welchem Lauf eine Anforderung gehört
const abweisen = new WeakMap<Anforderung, (grund: string) => void>(); // k.ablehnen des Laufs (für antworten())
const zuruecknehmen = new WeakMap<Anforderung, (grund: string) => void>(); // k.ablehnungZuruecknehmen des Laufs
const folge = new WeakMap<Anforderung, readonly string[]>(); // k.frage(…, { danach })
// Die Zahlenfelder, nach denen der Befehl nach dieser Frage gleich fragt (k.frage mit `danach`); sonst leer
export const folgeFelder = (f: Anforderung | null): readonly string[] => (f && folge.get(f)) ?? [];
// Grund der letzten Abweisung einer Eingabe der Oberfläche (antworten, eingabeAbweisen): Tippt der Nutzer weiter,
// nimmt eingabeZuruecknehmen() genau ihn zurück – eine Ablehnung des Befehls bleibt stehen
let eingabeGrundText: string | null = null;
let juengster: Lauf | null = null;

// `fertig` fehlt nur, solange der Befehl synchron anläuft (laufend steht vorher, sonst fände ein synchron
// werfender Befehl beim Aufräumen sich selbst nicht und `aktiv` bliebe hängen)
let laufend: { abbrechen: AbortController; fertig?: Promise<LaufErgebnis> } | null = null;
const laufenderBefehl = () => laufend;
let startNummer = 0; // jüngster Start gewinnt: wer beim Warten überholt wird, startet nicht mehr

// Größte Wartezeit, die setTimeout kann (Node und Chromium): darüber feuert die Uhr nach 1 ms – ein Fern-Client,
// der „praktisch unbegrenzt“ als große Zahl schickt, bekäme sofort ein falsches Zeitlimit
const LAENGSTE_UHR = 2 ** 31 - 1;

const abbruchAus = (s: AbortSignal) => (s.reason instanceof Abbruch ? s.reason : new Abbruch());

// Abbruch erkennen: eigener Abbruch, abgebrochene Kern-Anfrage oder ein AbortError nach unserem Abbruch
function istAbbruch(e: unknown, s: AbortSignal) {
  if (e instanceof Abbruch || (e as { code?: unknown } | null)?.code === "abgebrochen") return true;
  return s.aborted && (e === s.reason || (e as { name?: unknown } | null)?.name === "AbortError");
}

// Fehler als Meldung „fehler“ und als Laufergebnis (mit Code, z. B. vom Kern: „ungueltige_eingabe“)
function fehlerMelden(e: unknown): LaufErgebnis {
  const text = e instanceof Error ? e.message : String(e);
  const code = (e as { code?: unknown } | null)?.code;
  meldung.value = { text, art: "fehler" };
  return { status: "fehler", meldung: text, ...(typeof code === "string" && { code }) };
}

// Bricht den laufenden Befehl ab. Kopf.tsx hängt die Funktion direkt an onClick – ein Ereignis statt eines
// Textes zählt deshalb als „nutzer“.
export function abbrechen(grund?: string | Event) {
  laufend?.abbrechen.abort(new Abbruch(typeof grund === "string" ? grund : "nutzer"));
}

// Antwort des Nutzers (Oberfläche, Tastatur, Ansicht) auf die offene Frage. Feld-, Text- und Zahlen-Antworten prüft
// der Rahmen gegen die Felder (antwortPruefen): passt eine nicht (unbekanntes Feld, falsche Art, außerhalb min/max),
// kommt sie nicht beim Befehl an – die Frage gilt weiter und zeigt den Grund (wie k.ablehnen), Rückgabe false. Für
// Enter gilt die Gleichheitsregel: unveränderte Werte (Zahlenfelder bzw. Textfeld der Leiste) sind „fertig“, wenn die
// Frage das erlaubt – nicht für Feld-Antworten (die kommen ohne Enter). Die Fernsteuerung beantwortet direkt
// (beantworten, nach ihrer eigenen Auslegung) – Skripte sagen „fertig“ ausdrücklich.
export function antworten(a: Antwort) {
  const f = anforderung.peek();
  if (!f) return false;
  const r = antwortPruefen(f, a);
  if (!r.ok) {
    eingabeAbweisen(r.grund);
    return false;
  }
  f.beantworten(a.art === "feld" ? r.antwort : gleichheitsRegel(f, r.antwort));
  return true;
}

// Die Oberfläche weist eine Eingabe ab, bevor sie beim Befehl ankommt (keine Zahl, zu viele Maße, leeres Feld): die
// offene Frage zeigt den Grund wie bei k.ablehnen, der Befehl läuft weiter. false: keine Frage offen.
export function eingabeAbweisen(grund: string): boolean {
  const f = anforderung.peek();
  const ab = f && abweisen.get(f);
  if (!ab) return false;
  eingabeGrundText = grund;
  ab(grund);
  return true;
}
// Der Nutzer tippt weiter: ein Grund aus eingabeAbweisen (bzw. antworten) gilt nicht mehr. Andere Gründe bleiben.
export function eingabeZuruecknehmen(): void {
  const f = anforderung.peek();
  const grund = eingabeGrundText;
  if (!f || grund === null) return;
  eingabeGrundText = null;
  zuruecknehmen.get(f)?.(grund); // nur, wenn genau dieser Grund noch dasteht
}

// Startet einen Befehl. Ein laufender wird vorher abgebrochen (und sein Aufräumen abgewartet). Bestehende
// Aufrufer (`void starten(id)`) bleiben gültig; Skripte und die Fernsteuerung lesen das Ergebnis.
// `parameter` kommt als k.parameter beim Befehl an. Ein interner Befehl (Befehl.intern, z. B. Ziehen) wird
// nie der „jüngste“ Lauf, dem naechsteAnforderung() ohne Anker folgt – ein Skript hängt sich nicht an ihn.
// Befehle, die die gewählten Objekte löschen bzw. bewegen (Objekt-Sperre)
const SPERRE_VORHER: Readonly<Record<string, "loeschen" | "bewegen">> = {
  "bearbeiten.loeschen": "loeschen",
  "transform.verschieben": "bewegen",
  "transform.drehen": "bewegen",
  "transform.skalieren": "bewegen",
  "transform.aufBett": "bewegen",
  "transform.ziehen": "bewegen",
};

export function starten(id: string, o: { quelle?: Quelle; parameter?: unknown; name?: string; vorgaben?: "standard" | "zuletzt" } = {}): Promise<LaufErgebnis> {
  // `ende` steht, bevor laufen() synchron anläuft: aktiv/anforderung feuern ihre Abos schon darin, und wer dort
  // naechsteAnforderung() ruft, hängt sich an `ende`
  let melden: (p: Promise<LaufErgebnis>) => void = () => {};
  const lauf: Lauf = { nummer: ++startNummer, quelle: o.quelle ?? "nutzer", beendet: false, ende: new Promise((r) => (melden = r)) };
  if (!befehl(id)?.intern) juengster = lauf;
  melden(laufen(id, lauf, o.parameter, o.name, o.vorgaben).finally(() => (lauf.beendet = true)));
  return lauf.ende;
}

async function laufen(id: string, lauf: Lauf, parameter: unknown, name?: string, vorgaben?: "standard" | "zuletzt"): Promise<LaufErgebnis> {
  const b = befehl(id);
  // Laufenden Befehl abbrechen und sein Aufräumen abwarten – so lange, bis keiner mehr läuft
  // (zwischendurch kann ein anderer Start dazwischenkommen)
  while (laufend) {
    laufend.abbrechen.abort(new Abbruch("neuer_befehl"));
    await laufend.fertig?.catch(() => {});
    if (lauf.nummer !== startNummer) return { status: "ueberholt" };
  }
  if (lauf.nummer !== startNummer) return { status: "ueberholt" };
  meldungAufraeumen(); // Befehlswechsel: was der vorige Schritt meldete, gilt nicht für diesen
  if (b?.direkt) {
    try {
      b.direkt();
      return { status: "fertig" };
    } catch (e) {
      return fehlerMelden(e);
    }
  }
  if (!b?.ausfuehren) {
    const text = tr`„${b?.name ?? id}“ kommt in einem späteren Schritt`;
    meldung.value = { text, art: "info" };
    return { status: "fehler", meldung: text, code: b ? "nicht_gebaut" : "unbekannt" };
  }
  if (!umgebung) throw new Error(tr("Befehls-Rahmen nicht eingerichtet"));
  const u = umgebung;
  const steuerung = new AbortController();
  const aufraeumen: (() => void)[] = [];
  const eigene = new Set<Handle>();
  const schritte: string[] = [];
  const daten: Record<string, unknown> = {};
  const startAuswahl = u.zustand().auswahl;
  // Objekt-Sperre (szene/sperre.ts): Löschen und Bewegen gesperrter Objekte gar nicht erst anfangen – uebernehmen
  // lehnte den Schritt ohnehin ab, aber erst nach der Arbeit
  const sperre = SPERRE_VORHER[id];
  if (sperre) {
    try {
      sperrePruefen(u.zustand().szene, startAuswahl.objekte, sperre);
    } catch (e) {
      return fehlerMelden(e);
    }
  }
  const gegeben: Antwort[] = []; // die Antworten des Nutzers (für „als Schritt ins Rezept übernehmen“)
  let uebernahmeKette: Promise<void> = Promise.resolve(); // gefragte Übernahmen, der Reihe nach
  let offen: { f: Anforderung; danach?: readonly string[] } | null = null; // die gezeigte Frage dieses Laufs (ablehnen ersetzt ihr Objekt)
  let ausstehend: { grund: string } | undefined; // Ablehnung ohne offene Frage: gilt für die nächste

  const zeigen = (f: Anforderung, danach?: readonly string[]) => {
    herkunft.set(f, lauf);
    if (danach?.length) folge.set(f, danach);
    abweisen.set(f, (grund) => k.ablehnen(grund)); // k steht, bevor die erste Frage gezeigt wird
    zuruecknehmen.set(f, (grund) => k.ablehnungZuruecknehmen!(grund));
    // Neue Felder (anderer Hinweis, andere Felder, andere Gruppenwahl): Getipptes gilt nicht mehr
    const schluessel = feldSchluessel(f);
    if (schluessel !== eingabeSchluessel) {
      eingabeSchluessel = schluessel;
      eingabeLeeren();
    }
    anforderung.value = f;
  };

  const k: Kontext = {
    kern: u.kern(),
    signal: steuerung.signal,
    quelle: lauf.quelle,
    parameter,
    vorgaben,
    daten: (d) => Object.assign(daten, d),
    zustand: u.zustand,
    uebernehmen(schrittName, neu, o) {
      if (name) {
        const neuId = [...neu.szene.objekte.keys()].find((id) => !u.zustand().szene.objekte.has(id));
        const objekt = neuId && neu.szene.objekte.get(neuId);
        if (objekt) neu = { ...neu, szene: { ...neu.szene, objekte: new Map(neu.szene.objekte).set(objekt.id, { ...objekt, name }) } };
      }
      if (steuerung.signal.aborted) throw abbruchAus(steuerung.signal);
      const uebernehmenJetzt = () => {
        // Ersetzen nur den eigenen letzten Schritt – ohne ihn ein neuer Schritt
        if (o?.ersetzen && schritte.length > 0) {
          u.uebernehmen(schrittName, neu, { ersetzen: true });
          schritte[schritte.length - 1] = schrittName;
        } else {
          u.uebernehmen(schrittName, neu);
          schritte.push(schrittName);
        }
      };
      // Die Antwort auf die Frage des Hakens (Ja/Nein „ins Rezept?“) ist keine Antwort an den Befehl: nicht in gegeben
      const hakenFrage = (a: Omit<Anforderung, "beantworten">) =>
        k.frage(a).then((x) => {
          const i = gegeben.lastIndexOf(x);
          if (i >= 0) gegeben.splice(i, 1);
          return x;
        });
      const gefragt = lauf.quelle === "nutzer" && uebernahmeHaken && !b.intern && !o?.ersetzen
        ? uebernahmeHaken({ befehl: { id: b.id, name: b.name }, schritt: schrittName, vorher: u.zustand(), neu, startAuswahl, antworten: [...gegeben], parameter, frage: hakenFrage, nachBefehl: (f) => aufraeumen.push(f) })
        : null;
      if (!gefragt) return uebernehmenJetzt();
      // Die Antwort kommt später: der Befehl läuft weiter bzw. endet, das Ende des Laufs wartet auf sie
      uebernahmeKette = uebernahmeKette
        .then(() => gefragt)
        .then(
          (entscheid) => {
            if (steuerung.signal.aborted) return;
            if (entscheid === "uebernehmen") uebernehmenJetzt();
          },
          (fehler) => {
            if (!istAbbruch(fehler, steuerung.signal)) throw fehler;
          },
        );
    },
    frage(a, o) {
      if (steuerung.signal.aborted) return Promise.reject(abbruchAus(steuerung.signal));
      return new Promise<Antwort>((erfuellen, verwerfen) => {
        // Vergleich über `diese.f`, nicht über das erste Objekt: ablehnen() ersetzt es durch eine Kopie
        const weg = () => {
          if (offen === diese) offen = null;
          if (anforderung.peek() === diese.f) anforderung.value = null;
          steuerung.signal.removeEventListener("abort", abbruch);
        };
        const abbruch = () => (weg(), verwerfen(abbruchAus(steuerung.signal)));
        const abgelehnt = ausstehend ?? a.abgelehnt;
        ausstehend = undefined;
        // Hülle um beiEingabe: Getipptes für getippt/eingabe merken, dann die Vorschau des Befehls
        const beiEingabe = (w: (number | null)[]) => {
          eingabe.value = [...w];
          getippt.value = w.some((v) => v !== null);
          a.beiEingabe?.(w);
        };
        const diese = { f: { ...a, quelle: lauf.quelle, ...(abgelehnt && { abgelehnt }), beiEingabe, beantworten: (x: Antwort) => (weg(), gegeben.push(x), erfuellen(x)) } as Anforderung, danach: o?.danach };
        offen = diese;
        steuerung.signal.addEventListener("abort", abbruch, { once: true });
        zeigen(diese.f, diese.danach);
      });
    },
    ablehnen(grund) {
      if (steuerung.signal.aborted) return;
      if (offen && anforderung.peek() === offen.f) {
        offen.f = { ...offen.f, abgelehnt: { grund } }; // neues Objekt: das Signal feuert, beantworten bleibt gleich
        zeigen(offen.f, offen.danach);
      } else ausstehend = { grund };
    },
    ablehnungZuruecknehmen(grund) {
      if (steuerung.signal.aborted) return;
      const passt = (x: { grund: string } | undefined) => !!x && (grund === undefined || x.grund === grund);
      if (passt(ausstehend)) ausstehend = undefined;
      if (offen && anforderung.peek() === offen.f && passt(offen.f.abgelehnt)) {
        const { abgelehnt: _weg, ...ohne } = offen.f;
        offen.f = ohne as Anforderung; // neues Objekt wie bei ablehnen: das Signal feuert, beantworten bleibt gleich
        zeigen(offen.f, offen.danach);
      }
    },
    belegen(h) {
      belegt.add(h);
      eigene.add(h);
    },
    freigeben(h) {
      belegt.delete(h);
      eigene.delete(h);
    },
    amEnde(f) {
      aufraeumen.push(f);
    },
  };

  const eintrag: { abbrechen: AbortController; fertig?: Promise<LaufErgebnis> } = { abbrechen: steuerung };
  laufend = eintrag;
  aktiv.value = { id: b.id, name: b.name, quelle: lauf.quelle };
  eintrag.fertig = (async (): Promise<LaufErgebnis> => {
    let ergebnis: LaufErgebnis;
    try {
      await b.ausfuehren!(k);
      await uebernahmeKette; // gefragte Übernahmen (uebernahmeHaken) sind erst mit der Antwort fertig
      // Wer den Abbruch selbst abfängt und nichts übernommen hat, gilt trotzdem als abgebrochen
      ergebnis = steuerung.signal.aborted && schritte.length === 0 ? { status: "abgebrochen", grund: abbruchAus(steuerung.signal).grund } : { status: "fertig" };
    } catch (e) {
      if (istAbbruch(e, steuerung.signal)) {
        // Kern-Anfrage ohne unseren Abbruch abgebrochen (Kern neu gestartet …): ohne Grund
        const grund = steuerung.signal.aborted ? abbruchAus(steuerung.signal).grund : e instanceof Abbruch ? e.grund : undefined;
        ergebnis = { status: "abgebrochen", ...(grund !== undefined && { grund }) };
      } else ergebnis = fehlerMelden(e);
    } finally {
      for (const f of aufraeumen.reverse()) {
        try {
          f();
        } catch {
          /* Aufräumen darf das Beenden nie verhindern */
        }
      }
      for (const h of eigene) belegt.delete(h);
      const jetzt = laufenderBefehl(); // (Funktion statt Variable: TS engt `laufend` sonst fälschlich auf null ein)
      if (anforderung.peek() && jetzt?.abbrechen === steuerung) anforderung.value = null;
      if (jetzt?.abbrechen === steuerung) {
        laufend = null;
        aktiv.value = null;
        eingabeSchluessel = "";
        eingabeLeeren();
      }
      if (schritte.length && !b.intern) zuletzt.value = [b.id, ...zuletzt.peek().filter((x) => x !== b.id)].slice(0, 12);
    }
    return { ...ergebnis, ...(Object.keys(daten).length && { daten }), schritte, ...(ausstehend && { abgelehnt: ausstehend }) };
  })();
  return eintrag.fertig;
}

// Wartet ereignisgesteuert (ohne Abfrageschleife) auf die nächste Anforderung – für Skripte und Fernsteuerung.
// Verfolgt wird der Lauf von `seit` (sonst der zuletzt gestartete): startet zwischendurch jemand anderes einen
// Befehl, endet der verfolgte Lauf, und es kommt null statt der Frage des fremden Befehls. Eine Anforderung,
// die schon da ist und nicht `seit` ist, kommt sofort – auch die abgelehnte Kopie von `seit`.
// null = der Befehl ist zu Ende (fertig, abgebrochen, überholt, Fehler) oder es läuft keiner. Interne Befehle
// werden nie verfolgt: ohne Anker und ohne je gestarteten normalen Lauf kommt null, auch wenn ein interner fragt.
// Wirft Zeitlimit nach `zeitlimitMs`, Abbruch, wenn `signal` abbricht (Verbindung weg) – der Befehl läuft weiter.
// Ein Zeitlimit über LAENGSTE_UHR (≈ 24,8 Tage, also auch Infinity) oder NaN gilt als keins.
export function naechsteAnforderung(seit?: Anforderung | null, zeitlimitMs?: number, signal?: AbortSignal): Promise<Anforderung | null> {
  const lauf = (seit && herkunft.get(seit)) || juengster;
  const passt = (f: Anforderung | null): f is Anforderung => !!lauf && !!f && f !== seit && herkunft.get(f) === lauf;
  const jetzt = anforderung.peek();
  if (passt(jetzt)) return Promise.resolve(jetzt);
  if (!lauf || lauf.beendet) return Promise.resolve(null);
  const abbruchGrund = () => (signal?.reason instanceof Abbruch ? signal.reason : new Abbruch("client"));
  if (signal?.aborted) return Promise.reject(abbruchGrund());
  return new Promise((erfuellen, verwerfen) => {
    let erledigt = false;
    let uhr: ReturnType<typeof setTimeout> | undefined;
    const schluss = (f: () => void) => {
      if (erledigt) return;
      erledigt = true;
      clearTimeout(uhr);
      signal?.removeEventListener("abort", ab);
      queueMicrotask(() => aus()); // nicht im eigenen Signal-Aufruf abmelden
      f();
    };
    const ab = () => schluss(() => verwerfen(abbruchGrund()));
    const aus = anforderung.subscribe((f) => {
      if (passt(f)) schluss(() => erfuellen(f));
    });
    void lauf.ende.then(
      () => schluss(() => erfuellen(null)),
      () => schluss(() => erfuellen(null)),
    );
    if (zeitlimitMs !== undefined && zeitlimitMs <= LAENGSTE_UHR) uhr = setTimeout(() => schluss(() => verwerfen(new Zeitlimit(zeitlimitMs))), zeitlimitMs);
    signal?.addEventListener("abort", ab, { once: true });
  });
}

// ── Optionen und Tasten (eine Logik für Tastatur, Oberfläche, Fernsteuerung und Tests) ─────────────────

// Nächste wählbare Option einer Gruppe ab der gewählten, zyklisch, gesperrte übersprungen. Ohne gewählte
// beginnt es vorne (rückwärts: hinten). Ist sonst nichts wählbar, bleibt es bei der gewählten.
export function naechsteOption(g: WahlGruppe, rueckwaerts = false): string {
  const n = g.optionen.length;
  const start = g.optionen.findIndex((o) => o.an);
  for (let i = 1; i <= n; i++) {
    const j = start < 0 ? (rueckwaerts ? n - i : i - 1) : (((start + (rueckwaerts ? -i : i)) % n) + n) % n;
    if (!g.optionen[j].gesperrt) return g.optionen[j].wert;
  }
  throw new Error(tr`Gruppe „${g.name}“ hat keine wählbare Option`);
}

// Was eine Options-Taste auslöst: antworten({ art: "wahl", ...ziel })
export interface TastenWahl {
  gruppe?: string;
  wert: string;
}

// Während eines Befehls vergeben: Ebene „befehl“ (Enter, Esc, Tab, x/y/z), alles Globale (Strg+z …) und
// Umschalt+Tab (Feld zurück, tastatur.ts)
const RESERVIERT = new Set([...STANDARD.filter((t) => t.ebene !== "ansicht").map((t) => t.taste), "Umschalt+Tab"]);

// Ziel einer Gruppen-Taste. Ist gerade nichts wählbar (leere Liste aus verfuegbar(), alles gesperrt), bleibt es
// bei der gewählten – wie ein Klick auf eine gesperrte Option kommt sie an, und der Befehl kann sagen, warum
// nichts geht. Ganz ohne gewählte Option hat die Taste kein Ziel.
function gruppenZiel(g: WahlGruppe, rueckwaerts: boolean): TastenWahl | null {
  const wert = g.optionen.some((o) => !o.gesperrt) ? naechsteOption(g, rueckwaerts) : g.optionen.find((o) => o.an)?.wert;
  return wert === undefined ? null : { gruppe: g.id, wert };
}

// Alle Options-Tasten einer Anforderung: Taste (normiert wie ausEreignis) → Antwort. Gruppen-Tasten schalten
// zur nächsten Option, mit Umschalt zur vorigen. Wirft bei doppelt belegten oder reservierten Tasten und bei
// Ziffern/Komma/Minus, solange Felder da sind (die springen ins erste Feld) – so fällt ein Konflikt im Test
// auf und nicht erst, wenn eine Option still nicht reagiert. Geworfen wird nur bei falsch vergebenen Tasten,
// nie wegen der Optionen, die gerade zur Wahl stehen: die Prüfung gilt auch für eine Gruppen-Taste ohne Ziel,
// die dann nur in der Tabelle fehlt.
export function anforderungsTasten(a: Partial<Pick<Anforderung, "wahl" | "gruppen" | "felder">>): Map<string, TastenWahl> {
  const tasten = new Map<string, TastenWahl>();
  const woher = new Map<string, string>(); // Taste → wer sie belegt (für die Fehlermeldung)
  const belegen = (taste: string, ziel: TastenWahl | null, wer: string) => {
    const t = normieren(taste);
    if (RESERVIERT.has(t)) throw new Error(tr`Taste „${t}“ (${wer}) ist während eines Befehls reserviert`);
    if (a.felder?.length && /^[\d.,-]$/.test(t)) throw new Error(tr`Taste „${t}“ (${wer}) gehört der Zahleneingabe`);
    const alt = woher.get(t);
    if (alt) throw new Error(tr`Taste „${t}“ doppelt belegt: ${alt} und ${wer}`);
    woher.set(t, wer);
    if (ziel) tasten.set(t, ziel);
  };
  for (const w of a.wahl ?? []) if (w.taste) belegen(w.taste, { wert: w.wert }, tr`Option „${w.name}“`);
  for (const g of a.gruppen ?? []) {
    for (const o of g.optionen) if (o.taste) belegen(o.taste, { gruppe: g.id, wert: o.wert }, tr`Option „${o.name}“ (${g.name})`);
    if (g.taste) {
      belegen(g.taste, gruppenZiel(g, false), tr`Gruppe „${g.name}“`);
      belegen(`Umschalt+${g.taste}`, gruppenZiel(g, true), tr`Gruppe „${g.name}“ rückwärts`); // sprache: fest
    }
  }
  return tasten;
}

// `info` einheitlich als Zeilen: freier Text wird zeilenweise zu Werten ohne Namen
export function infoZeilen(info: Anforderung["info"]): InfoZeile[] {
  if (!info) return [];
  return typeof info === "string" ? info.split("\n").filter((z) => z.trim()).map((wert) => ({ wert })) : info;
}

// ── Felder: eine Logik für Oberfläche, Fernsteuerung und Tests ──────────────────────────────────────

type MitFeldern = Pick<Anforderung, "felder">;

// Ohne id gilt der Name – deutsch, auch wenn die Oberfläche englisch ist (Fern „feld=wert“, Antworten der Befehle)
export const feldId = (f: Feld): string => f.id ?? deutsch(f.name);
export const feldArt = (f: Feld): FeldArt => f.art ?? "zahl";
const inLeiste = (f: Feld) => f.ort !== "seite";

// Die Felder, die Enter in der Leiste als { art: "werte" } schickt – der Reihe nach. Ohne art/ort (alles bisher)
// sind das alle Felder.
export function leistenZahlen(a: MitFeldern): Feld[] {
  return a.felder.filter((f) => feldArt(f) === "zahl" && inLeiste(f));
}

// Das Textfeld, dessen Enter { art: "text" } schickt: das erste Textfeld der Leiste (weitere antworten mit „feld“)
export function leistenText(a: MitFeldern): Feld | undefined {
  return a.felder.find((f) => feldArt(f) === "text" && inLeiste(f));
}

// Feld zu einem Schlüssel (Antwort „feld“, Fern „name=wert“): genau Id oder Name, sonst normiert wie die
// Befehlssuche („hoehe“ findet „Höhe“) – nur eindeutig
export function feldSuchen(a: MitFeldern, schluessel: string): Feld | undefined {
  const genau = a.felder.filter((f) => feldId(f) === schluessel || f.name === schluessel);
  if (genau.length === 1) return genau[0];
  const q = normal(schluessel);
  if (!q) return undefined;
  const normiert = a.felder.filter((f) => normal(feldId(f)) === q || normal(f.name) === q);
  return normiert.length === 1 ? normiert[0] : undefined;
}

const zahlText = (v: number) => komma(String(v));

// Passt ein Wert zur Art des Feldes (und in min/max)? Zahl für zahl/regler, Text für text/datei, true/false für
// schalter – ohne Umdeuten: das macht die Fern-Auslegung vorher (Kurzschrift).
export function feldWertPruefen(f: Feld, wert: FeldWert): { ok: true; wert: FeldWert } | { ok: false; grund: string } {
  const art = feldArt(f);
  if (art === "zahl" || art === "regler") {
    if (typeof wert !== "number" || !Number.isFinite(wert)) return { ok: false, grund: tr`Feld „${f.name}“ nimmt eine Zahl` };
    if (f.min !== undefined && wert < f.min) return { ok: false, grund: tr`Feld „${f.name}“: ${zahlText(wert)} liegt unter dem kleinsten Wert ${zahlText(f.min)}` };
    if (f.max !== undefined && wert > f.max) return { ok: false, grund: tr`Feld „${f.name}“: ${zahlText(wert)} liegt über dem größten Wert ${zahlText(f.max)}` };
    return { ok: true, wert };
  }
  if (art === "schalter") return typeof wert === "boolean" ? { ok: true, wert } : { ok: false, grund: tr`Feld „${f.name}“ ist ein Schalter (an/aus)` };
  if (typeof wert !== "string") return { ok: false, grund: tr`Feld „${f.name}“ nimmt ${art === "datei" ? tr("einen Dateipfad") : tr("einen Text")}` };
  if (art === "datei" && f.endungen?.length && !f.endungen.some((e) => wert.toLowerCase().endsWith(e.toLowerCase())))
    return { ok: false, grund: tr`Feld „${f.name}“: erlaubt sind ${f.endungen.join(", ")}` };
  return { ok: true, wert };
}

export type Pruefung<T> = { ok: true; antwort: T } | { ok: false; grund: string };

// Zahlen für die Zahlenfelder der Leiste, der Reihe nach, wie die Befehlsleiste sie schickt: null = Feld leer →
// dessen `leer`; ein leeres Feld ohne `leer` ist nur am Ende erlaubt (die Liste wird dort gekürzt). min/max prüft
// der Aufrufer für das, was wirklich getippt bzw. gesetzt wurde (feldWertPruefen).
export function werteFuerFelder(felder: readonly Feld[], werte: readonly (number | null)[]): Pruefung<number[]> {
  if (werte.length > felder.length)
    return { ok: false, grund: tr`${werte.length} Zahlen, aber nur ${felder.length} Feld${felder.length === 1 ? "" : "er"} (${felder.map((x) => x.name).join(", ")})` };
  const letzte = werte.findLastIndex((v) => v !== null);
  if (letzte < 0) return { ok: false, grund: tr("Mindestens eine Zahl angeben („_“ heißt Feld leer)") };
  const aus: number[] = [];
  for (let i = 0; i <= letzte; i++) {
    const v = werte[i] ?? felder[i].leer ?? null;
    if (v === null) return { ok: false, grund: tr`Feld „${felder[i].name}“ darf nicht leer bleiben` };
    if (!Number.isFinite(v)) return { ok: false, grund: tr`Feld „${felder[i].name}“: keine gültige Zahl` };
    aus.push(v);
  }
  return { ok: true, antwort: aus };
}

// Ein Feld gezielt setzen (Fern „feld=wert“ bzw. { feld, wert }; in der Oberfläche die Felder der Seite) – als die
// Antwort, die der Befehl dafür bekommt (Zusage bei FeldArt): Zahlenfeld der Leiste → „werte“ (dieses Feld neu, die
// übrigen wie angezeigt: ihr `wert`, sonst leer), Textfeld der Leiste → „text“, alle anderen → „feld“ mit der Feld-Id.
// wert null = Feld leer: im Zahlenfeld der Leiste wie „_“, sonst gilt `leer` (falls es eins gibt).
export function feldAntwort(a: MitFeldern, schluessel: string, wert: FeldWert | null): Pruefung<Antwort> {
  const f = feldSuchen(a, schluessel);
  if (!f) {
    const ids = a.felder.map(feldId);
    return { ok: false, grund: tr`Feld „${schluessel}“ gibt es hier nicht${ids.length ? tr` (Felder: ${ids.join(", ")})` : ""}` };
  }
  const art = feldArt(f);
  if (art === "zahl" && inLeiste(f)) {
    if (wert !== null) {
      const p = feldWertPruefen(f, wert);
      if (!p.ok) return p;
    }
    const felder = leistenZahlen(a);
    const r = werteFuerFelder(felder, felder.map((x) => (x === f ? (wert as number | null) : (x.wert ?? null))));
    return r.ok ? { ok: true, antwort: { art: "werte", werte: r.antwort } } : r;
  }
  let w = wert;
  if (w === null) {
    if ((art === "zahl" || art === "regler") && f.leer !== undefined) w = f.leer;
    else return { ok: false, grund: tr`Feld „${f.name}“ braucht einen Wert` };
  }
  const p = feldWertPruefen(f, w);
  if (!p.ok) return p;
  if (art === "text" && f === leistenText(a)) return { ok: true, antwort: { art: "text", text: p.wert as string } };
  return { ok: true, antwort: { art: "feld", feld: feldId(f), wert: p.wert } };
}

// Feld-, Text- und Zahlen-Antworten gegen die Felder der Frage prüfen, Feld-Antworten in ihre Form bringen
// (feldAntwort). Zahlen der Leiste: nur min/max (Felder ohne Grenzen wie bisher ungeprüft). Punkte, Wahl, Achse und
// fertig gehen unverändert durch – die prüft der Befehl (k.ablehnen).
export function antwortPruefen(a: MitFeldern, antwort: Antwort): Pruefung<Antwort> {
  if (antwort.art === "feld") return feldAntwort(a, antwort.feld, antwort.wert);
  if (antwort.art === "text") return leistenText(a) ? { ok: true, antwort } : { ok: false, grund: tr("Diese Frage hat kein Textfeld") };
  if (antwort.art === "werte") {
    const felder = leistenZahlen(a);
    for (let i = 0; i < Math.min(felder.length, antwort.werte.length); i++) {
      if (felder[i].min === undefined && felder[i].max === undefined) continue;
      const p = feldWertPruefen(felder[i], antwort.werte[i]);
      if (!p.ok) return p;
    }
  }
  return { ok: true, antwort };
}

// Gleiche Zahl wie angezeigt? Die Oberfläche zeigt String(wert) und liest es zurück – das ist exakt; Skripte und
// Rundungen bekommen eine winzige Toleranz.
const gleich = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

// Gleichheitsregel: Enter mit unveränderten Werten. Bei „werte“ entspricht jede Zahl dem angezeigten
// `wert` ihres Zahlenfelds (ein Feld ohne `wert` dem, was es leer gilt: `leer`), und kein Feld mit `wert` fehlt;
// mindestens ein Feld zeigt einen Wert. Bei „text“ ist der Text gleich dem Text des Textfelds der Leiste.
export function unveraendert(a: MitFeldern, antwort: Antwort): boolean {
  if (antwort.art === "text") {
    const t = leistenText(a);
    return t?.text !== undefined && antwort.text === t.text;
  }
  if (antwort.art !== "werte") return false;
  const felder = leistenZahlen(a);
  if (!felder.some((f) => f.wert !== undefined) || antwort.werte.length > felder.length) return false;
  return felder.every((f, i) => {
    const v = antwort.werte[i];
    if (v === undefined) return f.wert === undefined; // gekürzt: nur leere Felder dürfen fehlen
    const soll = f.wert ?? f.leer;
    return soll !== undefined && gleich(v, soll);
  });
}

// Die Antwort, die beim Befehl ankommt: unverändert bestätigte Felder sind „fertig“, wenn die Frage das erlaubt
export function gleichheitsRegel(a: Pick<Anforderung, "felder" | "fertigErlaubt">, antwort: Antwort): Antwort {
  return a.fertigErlaubt && unveraendert(a, antwort) ? { art: "fertig" } : antwort;
}

// Was Strg+Z während eines Befehls auslöst (Befehls-Undo): die Option aus `rueckgaengig`, wenn es sie gibt und sie
// wählbar ist – sonst null (dann bricht Strg+Z wie bisher ab und nimmt den vorigen Szenen-Schritt zurück).
export function rueckgaengigAntwort(a: Pick<Anforderung, "rueckgaengig" | "wahl"> | null): Antwort | null {
  const wert = a?.rueckgaengig;
  if (wert === undefined) return null;
  const o = a?.wahl?.find((x) => x.wert === wert);
  return o && !o.gesperrt ? { art: "wahl", wert } : null;
}

// Schlüssel für das Zurücksetzen der Felder (Kopf.tsx hat noch eine eigene Kopie, das Regler-Panel importiert ihn von hier): nur
// ein neuer Hinweis, andere Felder (Id, Name, Art, Ort) oder eine andere Gruppenwahl setzen sie auf ihre Vorgaben.
// Werte gehören nicht dazu: eine abgelehnte Antwort (gleiche Frage, neues Objekt), eine Mausbewegung oder ein neuer
// `wert` nach einer Feld-Antwort lassen Getipptes stehen. Als JSON, damit „|“ oder „,“ in Namen nichts vermengen.
export function feldSchluessel(f: Pick<Anforderung, "hinweis" | "felder" | "gruppen"> | null): string {
  if (!f) return "";
  const felder = f.felder.map((x) => [feldId(x), x.name, feldArt(x), x.ort ?? "leiste"]);
  const gruppen = (f.gruppen ?? []).map((g) => [g.id, g.optionen.find((o) => o.an)?.wert ?? ""]);
  return JSON.stringify([f.hinweis, felder, gruppen]);
}

// Felder bzw. Gruppen mit `erweitert` von den übrigen trennen (Befehlsleiste und rechte Spalte): `einklappen` = false
// gibt alles als `sofort`, sonst stehen die erweiterten unter `mehr`; die Reihenfolge bleibt in beiden Teilen.
export function erweitertTeilen<T extends { erweitert?: true }>(liste: readonly T[], einklappen: boolean): { sofort: T[]; mehr: T[] } {
  if (!einklappen) return { sofort: [...liste], mehr: [] };
  return { sofort: liste.filter((x) => !x.erweitert), mehr: liste.filter((x) => x.erweitert) };
}

// ── Hook-Typen der Ansicht ─────────────────────────────────────────────────────────────────────────
// Die Ansicht ruft sie, Kontextmenü, Gruppen und Erzeuger hängen sich an – die Typen stehen hier, damit
// beide Seiten sie ohne die Ansicht kennen. T ist der Treffer der Ansicht (ansicht2.ts `Treffer`).
export interface ZeigerMod {
  umschalt: boolean;
  strg: boolean;
  alt?: boolean;
}
export type KontextHook<T> = (t: T, x: number, y: number) => void; // Rechtsklick ohne Zug (Fensterkoordinaten)
export type DoppelklickHook<T> = (t: T, mod: ZeigerMod) => void; // Doppelklick: eine Ebene tiefer (Gruppe → Mitglied)
export type VerbundKarte = ReadonlyMap<string, readonly string[]>; // Objekt → alle Mitglieder seiner Gruppe

// Zahleneingabe: deutsches Komma, einfache Ausdrücke (+ − × ÷ Klammern), Einheiten mm/cm/m/° werden verstanden, „%“
// teilt durch 100 (Skalieren: „150%“ = Faktor 1,5). Seit 1.0 auch die Funktionen der Rezept-Ausdrücke (min max abs
// round sqrt, pi – rezepte/ausdruck.ts): in einem Funktionsaufruf trennt das Komma die Argumente wie dort („max(1,5)“ =
// max(1; 5)); steht in der Klammer ein „;“, trennt das Semikolon und das Komma ist wieder Dezimalkomma („max(1,5; 2)“ = 2).
// Außerhalb von Funktionen bleibt das Komma Dezimalkomma. kommaHinweis nennt den Fall für das Eingabefeld.
export function zahlLesen(text: string): number | null {
  let t = text.trim().toLowerCase().replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-");
  let faktor = 1;
  const einheit = t.match(/(mm|cm|m|°|grad|%)$/);
  if (einheit) {
    faktor = einheit[1] === "cm" ? 10 : einheit[1] === "m" ? 1000 : einheit[1] === "%" ? 0.01 : 1;
    t = t.slice(0, -einheit[1].length).trim();
  }
  if (!/^[\d.,;+\-*/() a-z]+$/.test(t) || !t || t.length > 500) return null;
  // Kleiner Rechner ohne eval: rekursiver Abstieg; dez = Komma ist Dezimalkomma
  let i = 0;
  let tiefe = 0;
  const leer = () => {
    while (t[i] === " ") i++;
  };
  const zahl = (dez: boolean): number => {
    leer();
    if (++tiefe > 40) throw new Error();
    try {
      if (t[i] === "(") {
        i++;
        const v = summe(dez);
        leer();
        if (t[i++] !== ")") throw new Error();
        return v;
      }
      if (t[i] === "-") {
        i++;
        return -zahl(dez);
      }
      const name = /^[a-z]+/.exec(t.slice(i));
      if (name) {
        i += name[0].length;
        if (name[0] === "pi") return Math.PI;
        if (!Object.hasOwn(FUNKTIONEN, name[0])) throw new Error();
        const f = FUNKTIONEN[name[0]]!;
        leer();
        if (t[i++] !== "(") throw new Error();
        const trenner = semikolonInKlammer(t, i) ? ";" : ",";
        const args: number[] = [];
        leer();
        if (t[i] !== ")")
          for (;;) {
            args.push(summe(trenner === ";"));
            leer();
            if (t[i] !== trenner) break;
            i++;
          }
        if (t[i++] !== ")" || args.length < f.min || args.length > f.max) throw new Error();
        return f.f(args);
      }
      const m = (dez ? /^\d*[.,]?\d+|^\d+[.,]/ : /^\d*\.?\d+|^\d+\./).exec(t.slice(i));
      if (!m) throw new Error();
      i += m[0].length;
      return Number.parseFloat(m[0].replace(",", "."));
    } finally {
      tiefe--;
    }
  };
  const produkt = (dez: boolean): number => {
    let v = zahl(dez);
    for (leer(); t[i] === "*" || t[i] === "/"; leer()) v = t[i++] === "*" ? v * zahl(dez) : v / zahl(dez);
    return v;
  };
  const summe = (dez: boolean): number => {
    let v = produkt(dez);
    for (leer(); t[i] === "+" || t[i] === "-"; leer()) v = t[i++] === "+" ? v + produkt(dez) : v - produkt(dez);
    return v;
  };
  try {
    const v = summe(true);
    leer();
    return i === t.length && Number.isFinite(v) ? v * faktor : null;
  } catch {
    return null;
  }
}

// Mehrere Maße in einem Feld trennen: Leerraum, „;“ oder der Buchstabe „x“ zwischen zwei Maßen – außerhalb von Klammern
// („max(1; 5) 20“ sind zwei Maße). Eine Einheit darf mit Abstand hinter ihrer Zahl stehen („40 mm 20 mm“).
const EINHEIT_ALLEIN = /^(mm|cm|m|°|grad|%)$/i;
function massTeile(text: string): string[] {
  const t = text.trim();
  const teile: string[] = [];
  let tiefe = 0;
  let teil = "";
  const ablegen = () => {
    const x = teil.trim();
    if (x && EINHEIT_ALLEIN.test(x) && teile.length) teile[teile.length - 1] += x;
    else if (x) teile.push(x);
    teil = "";
  };
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (c === "(") tiefe++;
    else if (c === ")") tiefe--;
    const mal = (c === "x" || c === "X") && /[\d.)]\s*$/.test(t.slice(0, i)) && /^\s*[\d.(-]/.test(t.slice(i + 1));
    if (tiefe === 0 && (c === " " || c === ";" || mal)) ablegen();
    else teil += c;
  }
  ablegen();
  return teile;
}

/**
 * Die getippten Texte der Zahlenfelder der Leiste, je Feld einer: Stehen in EINEM Feld mehrere Maße („40 20“, „40x20“,
 * „40;20“ – wie im Terminal, und wie Tour und Hilfe es sagen), füllen sie dieses und die folgenden Felder. Ein Text, der
 * für sich schon eine Zahl oder Rechnung ist („40 + 20“, „40×20“ = 800), bleibt unberührt – was bisher galt, gilt weiter.
 * { ok: false, feld }: dieses Feld ist weder eine Zahl noch eine passende Reihe von Maßen (zu viele für die übrigen Felder);
 * `warum` und `text` sagen, was nicht passt (eingabeSatz macht daraus den Satz an der Leiste).
 * `o.danach`: so viele Zahlen fragt der Befehl gleich danach (folgeFelder) – was über das letzte Feld hinausgeht,
 * steht dann in `rest` statt abgewiesen zu werden.
 */
export type Verteilung = { ok: true; texte: string[]; rest: string[] } | { ok: false; feld: number; warum: "keine_zahl" | "zu_viele"; text: string };
export function zahlenVerteilen(texte: readonly string[], o: { danach?: number } = {}): Verteilung {
  const aus = texte.map((t) => t.trim());
  const rest: string[] = [];
  for (let i = 0; i < aus.length; i++) {
    const t = aus[i]!;
    if (t === "" || zahlLesen(t) !== null) continue;
    const teile = massTeile(t);
    if (teile.length < 2) return { ok: false, feld: i, warum: "keine_zahl", text: t };
    const unsinn = teile.find((x) => zahlLesen(x) === null);
    if (unsinn !== undefined) return { ok: false, feld: i, warum: "keine_zahl", text: unsinn };
    const platz = aus.length - i;
    if (teile.length > platz + (o.danach ?? 0)) return { ok: false, feld: i, warum: "zu_viele", text: t };
    for (const [j, x] of teile.entries()) (j < platz ? (aus[i + j] = x) : rest.push(x));
    i += teile.length - 1;
  }
  return { ok: true, texte: aus, rest };
}

// Namen als Aufzählung: „Breite“, „Breite und Tiefe“, „Breite, Tiefe und Höhe“
const aufzaehlen = (namen: readonly string[]) => (namen.length < 2 ? (namen[0] ?? "") : tr`${namen.slice(0, -1).join(", ")} und ${namen.at(-1)}`);

// Der Satz an der Leiste, wenn die Oberfläche eine Eingabe in den Zahlenfeldern abweist – was nicht geht und was
// stattdessen zu tippen ist. `namen`: die Zahlenfelder der Leiste, `danach`: folgeFelder der Frage.
export type EingabeFehler = { warum: "keine_zahl" | "zu_viele"; feld: number; text: string } | { warum: "fehlt"; feld: number } | { warum: "leer"; punkt: boolean };
export function eingabeSatz(e: EingabeFehler, namen: readonly string[], danach: readonly string[] = []): string {
  switch (e.warum) {
    case "keine_zahl":
      return tr`„${e.text}“ ist keine Zahl – tipp nur Ziffern, zum Beispiel 15`;
    case "zu_viele": {
      const frei = [...namen.slice(e.feld), ...danach];
      return tr`Zu viele Zahlen – hier ${frei.length === 1 ? tr("gehört") : tr("gehören")} nur ${aufzaehlen(frei)} hinein`;
    }
    case "fehlt":
      return tr`${namen[e.feld] ?? tr("Ein Feld")} fehlt – tipp dort eine Zahl`;
    case "leer":
      return tr`Noch keine Zahl getippt – tipp ${aufzaehlen(namen)}${e.punkt ? tr(" oder klick in die Ansicht") : ""}`;
  }
}

// Steht ab `von` bis zur schließenden Klammer (gleiche Tiefe) ein „;“?
function semikolonInKlammer(t: string, von: number): boolean {
  let tiefe = 0;
  for (let j = von; j < t.length; j++) {
    const c = t[j];
    if (c === "(") tiefe++;
    else if (c === ")") {
      if (tiefe === 0) return false;
      tiefe--;
    } else if (c === ";" && tiefe === 0) return true;
  }
  return false;
}

// Hinweis fürs Eingabefeld (1.0; das Komma bleibt Argument-Trenner, der Hinweis sagt es): ein Funktionsaufruf ohne „;“, in dem
// ein Komma zwischen zwei Ziffern steht, sieht nach Dezimalkomma aus, trennt aber Argumente –
// „max(1,5) = max(1; 5) – für 1,5 schreibe 1.5“. null: nichts mehrdeutig.
export function kommaHinweis(text: string): string | null {
  const t = text.trim();
  for (const m of t.matchAll(/\b(min|max|abs|round|sqrt)\s*\(/gi)) {
    const start = m.index! + m[0].length;
    let tiefe = 0;
    let ende = -1;
    const kommas: number[] = [];
    let semikolon = false;
    for (let j = start; j < t.length && ende < 0; j++) {
      const c = t[j];
      if (c === "(") tiefe++;
      else if (c === ")") tiefe === 0 ? (ende = j) : tiefe--;
      else if (tiefe === 0 && c === ";") semikolon = true;
      else if (tiefe === 0 && c === ",") kommas.push(j);
    }
    if (semikolon || ende < 0) continue;
    // Ziffer,Ziffer – und keine der beiden Zahlen hat schon einen Dezimalpunkt („max(1.5,2)“ ist eindeutig)
    const zweifel = kommas.find((j) => /(^|[^\d.])\d+$/.test(t.slice(start, j)) && /^\d+($|[^\d.])/.test(t.slice(j + 1, ende + 1)));
    if (zweifel === undefined) continue;
    const innen = t.slice(start, ende);
    const getrennt = innen.replace(/\s*,\s*/g, (x, off: number) => (kommas.includes(start + off + x.indexOf(",")) ? "; " : x));
    const vor = /\d+$/.exec(t.slice(start, zweifel))![0];
    const nach = /^\d+/.exec(t.slice(zweifel + 1))![0];
    return tr`${m[1]}(${innen}) = ${m[1]}(${getrennt}) – für ${vor},${nach} schreibe ${vor}.${nach}`;
  }
  return null;
}
