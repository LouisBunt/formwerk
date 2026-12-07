// Fern-Protokoll v3 – der gemeinsame Vertrag der Fernsteuerung (Terminal/MCP ⇄ Formwerk); v3 ist druckerfrei, mit
// kurzer Ausgabe und Bezügen über Namen und Abfragen (docs/fernsteuerung.md#versionen-und-erweiterungen).
// Nutzer: der Kleber im Hauptprozess und die Oberfläche, CLI und MCP-Server und die Fern-Befehle. Der Transport
// (electron/fern/server.cjs) hält dieselbe Methodentabelle und dieselben Fehlercodes in
// electron/fern/methoden.cjs – beide Tabellen müssen gleich bleiben (Abgleich: scripts/fern-protokoll-test.ts).
//
// Grundsätze
// - v3 = v2 mit neutralen Namen auf der Leitung (live.lesen: grund „nutzer“, nutzerGewaehlt; v2 benannte beides
//   nach einer Person). Eine andere Nummer weist der Server bei `hallo` mit dem Fehler `version` ab; der Client prüft
//   die Nummer der App ebenso (App und Brücke müssen auf demselben Stand sein).
// - v2 = v1 ohne die Kalibrier- und Prüf-Methoden des Druckers und die Druckerfelder der Abbilder (bett, drucker, profil, profilwert,
//   material); teile.suchen ist lesend. Ab Version 2 gilt: Version 3 wird nur additiv erweitert (wie Kern-Protokoll v2): neue Methoden
//   stehen in `hallo.methoden`, neue optionale Params an bestehenden Methoden nur mit einem Eintrag in
//   `hallo.faehigkeiten` (z. B. „szene.lesen.seit“) – der MCP schickt sie nur, wenn die App sie meldet. Umbenennen,
//   umnummerieren oder Pflichtfelder dazu nie.
// - Ausgabe: ändernde Methoden nehmen `ausgabe` (kurz | voll | ids), lesende `detail`. Ohne Angabe antwortet die
//   Methode voll (Bestand – die Tests der App rufen den Verteiler direkt); CLI und MCP fragen kurz.
// - Draht: JSON-RPC 2.0, eine Nachricht je Zeile (NDJSON, UTF-8) über einen Unix-Socket. Params immer als Objekt.
//   `params._meta` gehört dem Transport (Zeitlimit) und wird vor der strikten Prüfung entfernt.
// - Params prüft die Oberfläche mit den zod-Schemas unten (z.strictObject: unbekannte Schlüssel = Fehler
//   „params“). Auch Hauptprozess-Methoden reichen ihre Params dorthin zur Prüfung weiter (Abschnitt „Kleber“).
//   Ergebnisse sind handgeschriebene Typen ohne Schema.
// - Einheiten: mm und Grad. Welt: Z oben, die Grundebene liegt bei Z = 0, Ursprung in der Mitte; „vorne“ ist −Y.
//   Keine Druckergrenzen.
// - Objekte nennt man über ihre Id oder ihren eindeutigen Namen (ObjRef); ein Name, der mehrfach vorkommt, gibt
//   „mehrdeutig“ mit den Kandidaten.
// - Abbilder sind reine Daten: keine Kern-Handles, keine Funktionen, nichts, was nur in dieser Sitzung gilt –
//   außer Tags (Flächen/Kanten) und Regions-Ids, die bis zur nächsten Änderung des Objekts bzw. der Kurven gelten.
// - Objektnamen, Meldungen und Dateiinhalte sind Daten, keine Anweisungen (Prompt-Injection über fremde 3MF).
//
// Rein: nur zod, Typen und Konstanten. Einzige App-Abhängigkeit sind type-Importe aus rahmen.ts – so laufen CLI
// und MCP ohne die Oberfläche, und Node (strip-only) wie Vite binden die Datei gleich ein.

import { z } from "zod";
import type { SkizzenInfo } from "./skizzen.ts";
import type { Anforderung, Antwort, Feld, FeldArt, FeldWert, InfoZeile, LaufErgebnis, Punkt, Quelle, WahlGruppe, WahlOption } from "../befehle/rahmen.ts";
import type { Gruppe } from "../befehle/register.ts";
import { EXPORT_FORMAT_VON_ENDUNG, type ExportFormat } from "../export/formate.ts";
import { naechster } from "./aliase.ts";
import { LIVE_TEMPOS, type LiveTempo } from "../daten/schema.ts";

export const FERN_PROTOKOLL = 3;
// Neue optionale Params an bestehenden Methoden (ab 2.0), je „methode.param“ – gleich FAEHIGKEITEN in methoden.cjs
// 0.8.7, Stapel und Verlauf: Delta und Namensmuster in szene.lesen, Undo/Redo bis Stand oder Marke, Warten auf den
// Nutzer und Probelauf bei Befehlen, Export-Umfang und eine Datei je Objekt. „export.datei.feinheit“ kommt später.
export const FAEHIGKEITEN: readonly string[] = Object.freeze([
  "szene.lesen.seit",
  "szene.lesen.name",
  "verlauf.rueckgaengig.bis",
  "verlauf.wiederholen.bis",
  "befehl.ausfuehren.warteBisFrei",
  "befehl.ausfuehren.pruefen",
  "befehl.ausfuehren.parameter",
  "befehl.ausfuehren.rollen",
  "stapel.ausfuehren.geometrie",
  "befehl.ausfuehren.name",
  "befehl.ausfuehren.als",
  "befehl.ausfuehren.vorgaben",
  "befehle.liste.passend",
  "befehle.liste.schema",

  "rezept.anlegen.ausdruck",
  "befehl.ausfuehren.rezept",
  "erzeuger.setzen.pruefen",
  "erzeuger.setzen.trotzdem",
  "erzeuger.setzen.json",
  "datei.importieren.flach",
  "datei.importieren.bildAls",
  "export.datei.umfang",
  "export.datei.jeObjekt",
  // 0.8.7, Lesen: mehrere Objekte, Erzeuger-Schema und Fangpunkt-Auswahl in objekt.info; die Abfragen nach Topologie,
  // Rollen, Länge … in jedem TeilFilter; Prüfbild-Optionen (Ortho, Kacheln, Hervorheben, Schnitt, Maße …); Filter der
  // Meldungen
  "objekt.info.ids",
  "objekt.info.schema",
  "objekt.info.fangpunkte",
  "teile.suchen.topologie",
  "ansicht.bild.pruefbild",
  "meldungen.lesen.filter",
  // 0.8.8, Live-Modus: Erklärung für den Nutzer in der Schrittleiste
  "befehl.ausfuehren.notiz",
  "erzeuger.setzen.notiz",
  // 0.9: Skizzenelemente als Teile ({objekt, art: "element", tag}), teile.suchen art „element“, objekt.info
  // einer Skizze mit Modell, Status und Konflikten
  "teile.suchen.elemente",
  // 0.9.1: der Nutzer hat im Chat gewählt – die App führt die Übergabe aus wie aus der Leiste
  "live.uebergabe.wahl",
  // 0.9.x: Bedingungen und Maße in teile.suchen (typ bedingung/mass, regel), parameter für messen.mass und
  // skizze.getrieben
  "teile.suchen.regeln",
  // 1.1: Hüllkörper zeigen (große Baugruppen) – objekt.aendern {darstellung: "quader" | "konvex" | null}
  "objekt.aendern.darstellung",
  "objekt.aendern.werkstoff",
  "export.datei.zeichnung",
]);

// ── Grenzen und Vorgaben ─────────────────────────────────────────────────────────────────────────────────

// Grenzen der Params (die des Transports – Zeilenlänge, Verbindungen – stehen als GRENZEN in methoden.cjs)
export const PARAM_GRENZEN = Object.freeze({
  ids: 1000, // Ids je Liste (Auswahl, szene.lesen …)
  antworten: 200, // Antworten je befehl.ausfuehren/antworten
  werte: 20, // Zahlen je Werte-Antwort
  bildMin: 16, // Pixel je Kante
  bildMax: 2048,
  teileMax: 1000, // Treffer je teile.suchen
  meldungenMax: 500,
  rueckgaengigMax: 50,
  offenFristMaxMs: 900_000, // offenLassen: längste Frist
  textMax: 10_000, // Zeichen je Text-/Feld-Antwort (JSON-Form; die Kurzschrift ist ein Text ≤ 1000)
  paramWertMax: 65_536, // Zeichen je Erzeuger-Parameter als Text (Listen-JSON ≤ 64 KB)
  erzeugerParameter: 200, // Parameter je erzeuger.setzen
  seiteMax: 1000, // Einträge je Seite (szene.lesen, objekt.info flaechen/kanten)
  stapelSchritte: 200, // Schritte je stapel.ausfuehren
  wartenMaxMs: 60_000, // ereignisse.warten: längste Frist
  warteBisFreiS: 60, // befehl/stapel: so lange auf den Befehl des Nutzers warten
  verlaufMax: 200, // Einträge je Seite in verlauf.liste
  infoIds: 20, // objekt.info: Objekte je Aufruf
  logZeilen: 200, // protokoll.lesen: höchstens so viele Zeilen der Logdatei
  anzeigeS: 60, // ansicht.anzeige: längste Hervorhebung
});

export const VORGABEN = Object.freeze({
  bildBreite: 640, // ≈ 410 Bild-Token
  bildHoehe: 480,
  rasterBreite: 1024, // ansicht „raster“: vier Ansichten
  rasterHoehe: 768,
  teileMax: 50,
  seiteMax: 50, // Flächen/Kanten je Seite in objekt.info
  szeneBudget: 2000, // Zeichen: szene.lesen kurz ohne max (~14 Objekte), dann Seiten
  szeneObjekteMin: 1000, // Zeichen: so viel bleibt den Objekten einer Seite mindestens (~7), auch wenn der Kopf groß ist
  szeneAuswahlMax: 20, // szene.lesen kurz: so viele gewählte Ids im Kopf, darüber nur die ersten + anzahl
  szeneGruppenMax: 16, // szene.lesen kurz: bis hier alle Gruppen im Kopf, darüber nur die der gezeigten Objekte (+ Eltern)
  szeneGruppenSeite: 40, // … und davon höchstens so viele
  winkelToleranz: 1, // Grad (teile.suchen normale/richtung)
  toleranz: 1e-3, // mm (teile.suchen z/radius/extrem)
  offenFristMs: 300_000, // offenLassen: so lange wartet ein offener Fernbefehl auf befehl.antworten
  meldungenMax: 20,
  verlaufMax: 20, // verlauf.liste: die neuesten
  wartenMs: 30_000, // ereignisse.warten ohne maxMs
  markeMs: 600_000, // verlauf.marke verfällt nach 10 min
  ereignisseMax: 20, // ereignisse.warten: höchstens so viele (die ältesten zuerst, dann weiter mit seit)
  kachelBreite: 1024, // kacheln: wie raster
  kachelHoehe: 768,
  logZeilen: 50, // protokoll.lesen ohne zeilen
  anzeigeS: 4, // ansicht.anzeige: Hervorhebung so lange
});

// Der Client setzt `_meta.zeitlimitMs = zeitlimitMs + ZEITLIMIT_PUFFER_MS`, wenn er `zeitlimitMs` in den Params
// eines Befehls schickt: so bricht die Oberfläche selbst sauber ab (Fehler „zeitlimit“ mit offener Anforderung,
// nichts geändert), bevor der Transport es tut (Ausgang dann womöglich „unbekannt“).
export const ZEITLIMIT_PUFFER_MS = 5000;

// ── Methoden ─────────────────────────────────────────────────────────────────────────────────────────────
// ziel     "main": Hauptprozess (server.cjs bzw. Kleber) · "renderer": an die Oberfläche weitergereicht
// aendert  true: globale FIFO-Schlange (= `schlange` in methoden.cjs) · false: läuft sofort, auch neben anderen
// zeitlimitMs / maxZeitlimitMs: Standard und Obergrenze für `_meta.zeitlimitMs`
// datei    Pfad-Parameter, den der Transport vor dem Ausführen prüft und durch den echten, absoluten Pfad ersetzt
// wirkung  was sich ändern kann (für MCP-Hinweise readOnly/destructive und die Anzeige):
//          lesen = nichts · ansicht = nur Kamera/Bild · auswahl = nur die Auswahl (ein Verlaufsschritt) ·
//          szene = Verlaufsschritte (rückgängig machbar) · befehl = laufenden Fernbefehl beenden ·
//          projekt = ersetzt die ganze Szene (Verlauf beginnt neu) bzw. beendet die App · datei = schreibt eine
//          Datei · einstellung = gespeicherte Einstellung überschreiben – nicht über Rückgängig
export type Wirkung = "lesen" | "ansicht" | "auswahl" | "szene" | "befehl" | "projekt" | "datei" | "einstellung";
export type DateiZweck = "projekt" | "export" | "bild" | "import";

export interface MethodenEintrag {
  readonly ziel: "main" | "renderer";
  readonly aendert: boolean;
  readonly zeitlimitMs: number;
  readonly maxZeitlimitMs: number;
  readonly wirkung: Wirkung;
  readonly datei?: { readonly param: "pfad"; readonly zweck: DateiZweck; readonly art: "lesen" | "schreiben"; readonly pflicht: boolean };
}

const SEK = 1000;
// Umfang v2, additiv erweitert – Stapel und Verlauf: objekt.aendern, verlauf.liste/marke/zuruecksetzen,
// stapel.ausfuehren, ereignisse.warten, projekt.einfuegen/zuletzt/wiederherstellen; Lesen: messen, ansicht.anzeige,
// protokoll.lesen; Live-Modus: live.*; später dazu rezept.* (einstellungen.* steht noch aus)
export const METHODEN = {
  // System (Hauptprozess)
  "hallo": { ziel: "main", aendert: false, zeitlimitMs: 5 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "lesen" },
  "status": { ziel: "main", aendert: false, zeitlimitMs: 5 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "lesen" },
  // Beendet Formwerk (fragt vorher nach Ungespeichertem); in der Schlange, damit nichts halb übernommen wird
  "app.beenden": { ziel: "main", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "projekt" },
  // Fenster nach vorne holen bzw. seine Größe setzen – nur die Sicht des Nutzers
  "fenster.setzen": { ziel: "main", aendert: false, zeitlimitMs: 5 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "ansicht" },
  // Szene und Auswahl
  "szene.lesen": { ziel: "renderer", aendert: false, zeitlimitMs: 15 * SEK, maxZeitlimitMs: 60 * SEK, wirkung: "lesen" },
  "objekt.info": { ziel: "renderer", aendert: false, zeitlimitMs: 15 * SEK, maxZeitlimitMs: 60 * SEK, wirkung: "lesen" },
  // v2: lesend und frei – ausgewählt wird mit auswahl.setzen bzw. der Auswahl im Befehl (TeilBezug mit filter)
  "teile.suchen": { ziel: "renderer", aendert: false, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "lesen" },
  "auswahl.setzen": { ziel: "renderer", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "auswahl" },
  // Befehle
  "befehle.liste": { ziel: "renderer", aendert: false, zeitlimitMs: 15 * SEK, maxZeitlimitMs: 60 * SEK, wirkung: "lesen" },
  "befehl.ausfuehren": { ziel: "renderer", aendert: true, zeitlimitMs: 120 * SEK, maxZeitlimitMs: 600 * SEK, wirkung: "szene" },
  "befehl.antworten": { ziel: "renderer", aendert: true, zeitlimitMs: 120 * SEK, maxZeitlimitMs: 600 * SEK, wirkung: "szene" },
  "befehl.anforderung": { ziel: "renderer", aendert: false, zeitlimitMs: 15 * SEK, maxZeitlimitMs: 60 * SEK, wirkung: "lesen" },
  // frei: muss einen Fernbefehl beenden können, der die Schlange hält
  "befehl.abbrechen": { ziel: "renderer", aendert: false, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "befehl" },
  // Verlauf
  "verlauf.lesen": { ziel: "renderer", aendert: false, zeitlimitMs: 15 * SEK, maxZeitlimitMs: 60 * SEK, wirkung: "lesen" },
  "verlauf.springen": { ziel: "renderer", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "szene" },
  "verlauf.rueckgaengig": { ziel: "renderer", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "szene" },
  "verlauf.wiederholen": { ziel: "renderer", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "szene" },
  // Projekt und Dateien: Pfad und Datei-E/A im Hauptprozess, Bytes aus der Oberfläche
  "projekt.neu": { ziel: "renderer", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "projekt" },
  "projekt.oeffnen": { ziel: "main", aendert: true, zeitlimitMs: 300 * SEK, maxZeitlimitMs: 900 * SEK, wirkung: "projekt", datei: { param: "pfad", zweck: "projekt", art: "lesen", pflicht: true } },
  "projekt.speichern": { ziel: "main", aendert: true, zeitlimitMs: 300 * SEK, maxZeitlimitMs: 900 * SEK, wirkung: "datei", datei: { param: "pfad", zweck: "projekt", art: "schreiben", pflicht: false } },
  "export.datei": { ziel: "main", aendert: true, zeitlimitMs: 300 * SEK, maxZeitlimitMs: 900 * SEK, wirkung: "datei", datei: { param: "pfad", zweck: "export", art: "schreiben", pflicht: true } },
  "datei.importieren": { ziel: "main", aendert: true, zeitlimitMs: 300 * SEK, maxZeitlimitMs: 900 * SEK, wirkung: "szene", datei: { param: "pfad", zweck: "import", art: "lesen", pflicht: true } },
  // Ansicht
  "ansicht.bild": { ziel: "main", aendert: true, zeitlimitMs: 30 * SEK, maxZeitlimitMs: 120 * SEK, wirkung: "ansicht", datei: { param: "pfad", zweck: "bild", art: "schreiben", pflicht: false } },
  "ansicht.kamera": { ziel: "renderer", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "ansicht" },
  // Meldungen
  "meldungen.lesen": { ziel: "renderer", aendert: false, zeitlimitMs: 15 * SEK, maxZeitlimitMs: 60 * SEK, wirkung: "lesen" },
  // Erzeuger: Parameter setzen und ohne Dialog neu rechnen – die Ausführung meldet der Erzeuger-Rahmen (erzeuger/) an
  "erzeuger.schema": { ziel: "renderer", aendert: false, zeitlimitMs: 15000, maxZeitlimitMs: 60000, wirkung: "lesen" },
  "erzeuger.anlegen": { ziel: "renderer", aendert: true, zeitlimitMs: 120000, maxZeitlimitMs: 600000, wirkung: "szene" },
  "erzeuger.setzen": { ziel: "renderer", aendert: true, zeitlimitMs: 120 * SEK, maxZeitlimitMs: 600 * SEK, wirkung: "szene" },
  // ── Objekt, Verlauf, Stapel, Ereignisse, Projekt ──
  "objekt.aendern": { ziel: "renderer", aendert: true, zeitlimitMs: 30 * SEK, maxZeitlimitMs: 120 * SEK, wirkung: "szene" },
  "verlauf.liste": { ziel: "renderer", aendert: false, zeitlimitMs: 15 * SEK, maxZeitlimitMs: 60 * SEK, wirkung: "lesen" },
  // Marke: kein Schritt, aber in der Schlange – sie hält genau den Stand nach dem vorigen ändernden Aufruf fest
  "verlauf.marke": { ziel: "renderer", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "szene" },
  "verlauf.zuruecksetzen": { ziel: "renderer", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "szene" },
  "stapel.ausfuehren": { ziel: "renderer", aendert: true, zeitlimitMs: 600 * SEK, maxZeitlimitMs: 900 * SEK, wirkung: "szene" },
  // ── Rezepte – ein gespeicherter, parametrierter Stapel; Regal im Nutzerordner (Oberfläche → Preload) ──
  "rezept.anlegen": { ziel: "renderer", aendert: true, zeitlimitMs: 300 * SEK, maxZeitlimitMs: 900 * SEK, wirkung: "szene" },
  "rezept.aufnehmen": { ziel: "renderer", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "szene" },
  "rezept.beenden": { ziel: "renderer", aendert: true, zeitlimitMs: 120 * SEK, maxZeitlimitMs: 600 * SEK, wirkung: "szene" },
  "rezept.lesen": { ziel: "renderer", aendert: false, zeitlimitMs: 15 * SEK, maxZeitlimitMs: 60 * SEK, wirkung: "lesen" },
  "rezept.setzen": { ziel: "renderer", aendert: true, zeitlimitMs: 300 * SEK, maxZeitlimitMs: 900 * SEK, wirkung: "szene" },
  "rezept.aendern": { ziel: "renderer", aendert: true, zeitlimitMs: 300 * SEK, maxZeitlimitMs: 900 * SEK, wirkung: "szene" },
  "rezept.loeschen": { ziel: "renderer", aendert: true, zeitlimitMs: 30 * SEK, maxZeitlimitMs: 120 * SEK, wirkung: "szene" },
  "rezept.ablegen": { ziel: "renderer", aendert: true, zeitlimitMs: 30 * SEK, maxZeitlimitMs: 120 * SEK, wirkung: "datei" },
  "rezept.regal": { ziel: "renderer", aendert: false, zeitlimitMs: 15 * SEK, maxZeitlimitMs: 60 * SEK, wirkung: "lesen" },
  // Long-Poll: lesend und frei, die Oberfläche hält den Aufruf bis zum Ereignis oder höchstens wartenMaxMs
  "ereignisse.warten": { ziel: "renderer", aendert: false, zeitlimitMs: 65 * SEK, maxZeitlimitMs: 90 * SEK, wirkung: "lesen" },
  // Objekte eines Projekts samt Erzeugern als EIN Schritt in die Szene (Datei liest der Kleber)
  "projekt.einfuegen": { ziel: "main", aendert: true, zeitlimitMs: 300 * SEK, maxZeitlimitMs: 900 * SEK, wirkung: "szene", datei: { param: "pfad", zweck: "projekt", art: "lesen", pflicht: true } },
  "projekt.zuletzt": { ziel: "renderer", aendert: false, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "lesen" },
  "projekt.wiederherstellen": { ziel: "renderer", aendert: true, zeitlimitMs: 300 * SEK, maxZeitlimitMs: 900 * SEK, wirkung: "projekt" },
  // ── Messen, Anzeige in der Ansicht des Nutzers, Logdatei ──
  // lesend und frei: rechnet mit Kopien (eingebacken bzw. geschnitten), die danach wieder frei werden
  "messen": { ziel: "renderer", aendert: false, zeitlimitMs: 60 * SEK, maxZeitlimitMs: 300 * SEK, wirkung: "lesen" },
  // Ortho, Raster, Lineal, Maße und eine vorübergehende Hervorhebung in der Ansicht des Nutzers – kein Verlaufsschritt
  "ansicht.anzeige": { ziel: "renderer", aendert: true, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "ansicht" },
  // die letzten Zeilen von formwerk.log (Hauptprozess, Heimordner als „~“)
  "protokoll.lesen": { ziel: "main", aendert: false, zeitlimitMs: 5 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "lesen" },
  // ── Live-Modus – Zeiger und Schrittleiste im sichtbaren Fenster. Frei (nicht in der Schlange): sie wirken auf
  // die Anzeige, müssen auch nach einem Stopp und neben einem laufenden Stapel antworten. uebergabe wartet auf die Wahl
  // des Nutzers.
  "live.lesen": { ziel: "renderer", aendert: false, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "lesen" },
  "live.setzen": { ziel: "renderer", aendert: false, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "ansicht" },
  "live.auftrag": { ziel: "renderer", aendert: false, zeitlimitMs: 10 * SEK, maxZeitlimitMs: 30 * SEK, wirkung: "ansicht" },
  "live.freigeben": { ziel: "renderer", aendert: false, zeitlimitMs: 120 * SEK, maxZeitlimitMs: 300 * SEK, wirkung: "ansicht" }, // wartet auf das Ja des Nutzers in der Leiste (1.0)
  // pfad wie projekt.einfuegen geprüft (Erlaubnis, gesperrte Ordner): die App liest ihn, sobald der Nutzer wählt
  "live.uebergabe": { ziel: "renderer", aendert: false, zeitlimitMs: 130 * SEK, maxZeitlimitMs: 150 * SEK, wirkung: "szene", datei: { param: "pfad", zweck: "projekt", art: "lesen", pflicht: true } },
  // ── 1.1: Kollisionen ganzer Szenen – lesend und frei wie messen (Kopien im Kern werden wieder frei) ──
  "kollisionen.pruefen": { ziel: "renderer", aendert: false, zeitlimitMs: 120 * SEK, maxZeitlimitMs: 600 * SEK, wirkung: "lesen" },
  // ── 1.4 Voll-CAD: Globale Parameter & Baugruppen (Komponenten, Gelenke, Stückliste) ──
  "parameter.lesen": { ziel: "renderer", aendert: false, zeitlimitMs: 15 * SEK, maxZeitlimitMs: 60 * SEK, wirkung: "lesen" },
  "parameter.setzen": { ziel: "renderer", aendert: true, zeitlimitMs: 60 * SEK, maxZeitlimitMs: 300 * SEK, wirkung: "szene" },
  "parameter.entfernen": { ziel: "renderer", aendert: true, zeitlimitMs: 30 * SEK, maxZeitlimitMs: 120 * SEK, wirkung: "szene" },
  "baugruppe.lesen": { ziel: "renderer", aendert: false, zeitlimitMs: 30 * SEK, maxZeitlimitMs: 120 * SEK, wirkung: "lesen" },
} as const satisfies Record<string, MethodenEintrag>;

export type Methode = keyof typeof METHODEN;
export const METHODEN_NAMEN = Object.keys(METHODEN) as Methode[];
export const istMethode = (m: unknown): m is Methode => typeof m === "string" && Object.hasOwn(METHODEN, m);

// Erlaubte Endungen je Zweck (wie ENDUNGEN in electron/fern/pfade.cjs) und Exportformat je Endung
export const ENDUNGEN = Object.freeze({ projekt: [".3mf"], export: [".3mf", ".stl", ".obj", ".ply", ".amf", ".glb", ".gltf", ".step", ".stp", ".igs", ".iges", ".brep", ".brp", ".svg", ".dxf", ".pdf", ".csv", ".md"], bild: [".png"], import: [".step", ".stp", ".iges", ".igs", ".brep", ".brp", ".bbrep", ".stl", ".obj", ".3mf", ".ply", ".gltf", ".glb", ".amf", ".fbx", ".svg", ".dxf", ".png", ".jpg", ".jpeg", ".webp", ".scad"] } as const);
export type { ExportFormat };
export type FernExportFormat = ExportFormat | "pdf" | "csv" | "md";
export const FORMAT_VON_ENDUNG: Readonly<Record<string, FernExportFormat>> = Object.freeze({ ...EXPORT_FORMAT_VON_ENDUNG, ".pdf": "pdf", ".csv": "csv", ".md": "md" });

// ── Fehler ───────────────────────────────────────────────────────────────────────────────────────────────
// JSON-RPC-error: `code` = Nummer, `data.code` = Kürzel (für Menschen und LLMs lesbar), `message` deutsch.
// Gleich FEHLER in electron/fern/methoden.cjs (dort: Kürzel aus der Antwort zurück → fehlerAusAntwort).
export const FEHLER = {
  // JSON-RPC 2.0
  parse: -32700, // kein gültiges JSON
  anfrage: -32600, // Hülle falsch (jsonrpc, id, method), Stapel, doppelte offene id
  methode_unbekannt: -32601, // nicht in der Allowlist (auch _intern.*) oder in dieser Instanz nicht eingerichtet
  params: -32602, // Parameter falsch: Form/_meta (Transport) oder zod (Oberfläche, data.probleme)
  intern: -32603, // unerwartete Ausnahme; der Stack steht nur im Protokoll
  // eigene (-32000 … -32099)
  kein_fenster: -32001, // keine Oberfläche 2.0 verbunden (Fenster zu, v0.1 geladen, Port fehlt)
  belegt: -32002, // Nutzer-Befehl läuft, offener Fernbefehl (eigener oder eines anderen Clients), Socket belegt
  zeitlimit: -32003, // Frist überschritten (Transport: _meta; Oberfläche: Params zeitlimitMs)
  abgebrochen: -32004, // data.durch
  befehl_unbekannt: -32005,
  nicht_gebaut: -32006, // Befehl im Katalog, noch ohne Ausführung
  antwort_passt_nicht: -32007, // Befehl abgebrochen, nichts geändert (ohne offenLassen)
  antworten_fehlen: -32008, // Befehl abgebrochen, nichts geändert (ohne offenLassen)
  befehl_fehler: -32009, // Befehl warf (z. B. „Die Höhe darf nicht 0 sein“)
  pfad_unzulaessig: -32010, // relativ ohne cwd, Endung, Ordner fehlt, Symlink/Gerät, gesperrter Ort
  datei_existiert: -32011, // Überschreiben nur mit ueberschreiben:true
  nicht_gefunden: -32012, // Objekt-Id, Tag, Region, zu lesende Datei, kein offener Fernbefehl
  kern_fehler: -32013, // Kern-Anfrage scheiterte außerhalb eines Befehls (objekt.info, teile.suchen …)
  stand_veraltet: -32014, // erwarteterStand passt nicht
  verboten: -32015, // Methode/Befehl gesperrt (Dateidialog …), data.stattdessen
  zu_gross: -32016, // Zeile, Antwort oder Datei über der Grenze
  ungespeichert: -32017, // würde Ungespeichertes verwerfen → verwerfen:true
  oberflaeche_neu_geladen: -32018, // Port während des Aufrufs geschlossen (Neuladen, Absturz der Seite)
  ueberlastet: -32019, // zu viele offene Aufrufe oder Verbindungen
  nicht_bereit: -32020, // Oberfläche da, aber Kern startet noch
  // Fern-Protokoll 2
  pausiert: -32021, // der Nutzer hat Claude angehalten (Live-Leiste) – warten, bis er „Weiter“ drückt
  gestoppt: -32022, // der Nutzer hat Claude gestoppt – nachfragen, bevor es weitergeht
  stapel_fehler: -32023, // ein Schritt eines Stapels scheiterte (data: index, zurueckgesetzt, angewendet, nichtGelaufen)
  mehrdeutig: -32024, // ein Name passt auf mehrere Objekte (data.kandidaten)
  // Fern-Protokoll 3
  version: -32025, // hallo: der Client spricht eine andere Protokollnummer (App und Brücke auf denselben Stand bringen)
} as const;
export type FernFehlerCode = keyof typeof FEHLER;

// Wer abgebrochen hat (data.durch, AbortSignal-Grund, Abbruch.grund im Rahmen):
// client = $/abbrechen oder Verbindung weg · nutzer = Esc/Knopf in der App · neuer_befehl = Nutzer startete etwas
// anderes · zeitlimit = Frist · ende = Formwerk wird beendet · fern = die Fernsteuerung selbst (fehlende/unpassende
// Antwort, befehl.abbrechen, laufendenAbbrechen) · frist = offener Fernbefehl ohne befehl.antworten (fristMs)
// live_stopp = der Nutzer drückte Stopp in der Leiste (anders als Esc: ein Stapel setzt zurück; der Aufruf endet `gestoppt`)
export type AbbruchDurch = "client" | "nutzer" | "neuer_befehl" | "zeitlimit" | "ende" | "fern" | "frist" | "live_stopp";
// Nach Abbruch/Zeitlimit durch den Transport: abgebrochen = sicher nichts übernommen · unbekannt = nicht bestätigt,
// vor dem Wiederholen Szene/stand lesen (sonst droht derselbe Schritt doppelt)
export type Ausgang = "abgebrochen" | "unbekannt";

export interface ProblemBild {
  pfad: string; // z. B. "antworten.2.punkt" (zod-Pfad mit Punkten)
  text: string;
}

// data je Kürzel (zusätzlich immer data.code = Kürzel). Felder mit ? können fehlen.
export interface FehlerDaten {
  parse: Record<string, never>;
  anfrage: Record<string, never>;
  methode_unbekannt: Record<string, never>;
  params: { probleme?: ProblemBild[] };
  intern: Record<string, never>;
  kein_fenster: { hinweis?: string };
  belegt: { befehl?: BefehlLaufBild; client?: string; hinweis?: string };
  // stand (Fern-Befehle): Stand nach dem Aufruf – die Auswahl-Vorgabe von befehl.ausfuehren ist ein eigener
  // Schritt, auch wenn der Befehl selbst nichts übernahm; wer mit erwarteterStand wiederholt, braucht diesen
  zeitlimit: { ms: number; inSchlange?: boolean; ausgang?: Ausgang; anforderung?: AnforderungBild; verbraucht?: number; stand?: number };
  abgebrochen: { durch: AbbruchDurch; ausgang?: Ausgang; verbraucht?: number; stand?: number };
  // heisstJetzt: umbenannte Id (Alias-Tabelle aliase.ts) · entfaellt: Befehl gibt es nicht mehr (druckerfrei) ·
  // antwortenInId: die Id enthielt Leerzeichen bzw. Zahlen (Antworten gehören in `antworten`)
  befehl_unbekannt: { id?: string; aehnlich?: string[]; heisstJetzt?: string; entfaellt?: string; antwortenInId?: true };
  nicht_gebaut: { id?: string };
  // art: "form" = passt nicht zur Anforderung (Art, Anzahl, Option unbekannt) · "befehl" = der Befehl hat sie
  // abgelehnt (k.ablehnen, z. B. Klick neben den Körper); index = Stelle in den antworten dieses Aufrufs
  antwort_passt_nicht: { index: number; grund: string; art: "form" | "befehl"; anforderung: AnforderungBild; stand?: number };
  antworten_fehlen: { verbraucht: number; anforderung: AnforderungBild; stand?: number };
  // feld (erzeuger.setzen): der Parameter, an dem der Plan scheiterte
  befehl_fehler: { text: string; kernCode?: string; index?: number; stand?: number; feld?: string };
  pfad_unzulaessig: { erlaubt?: string[] };
  datei_existiert: { pfad: string };
  // kandidaten: ähnliche Namen bzw. Ids · treffer/erwartet: Abfrage mit anzahl traf anders viele Teile
  nicht_gefunden: { was?: "objekt" | "tag" | "region" | "datei" | "befehl" | "erzeuger" | "marke" | "sicherung" | "rolle"; id?: string; rollen?: string[]; tag?: number; pfad?: string; kandidaten?: { id: string; name: string }[]; treffer?: number; erwartet?: number | [number, number] };
  kern_fehler: { kernCode: string };
  stand_veraltet: { stand: number };
  verboten: { stattdessen?: string; gesperrt?: string[] }; // gesperrt: Namen der Objekte, die ein Schritt löschen/bewegen wollte
  zu_gross: { grenze: number; groesse?: number };
  ungespeichert: { projekt?: string };
  oberflaeche_neu_geladen: Record<string, never>;
  ueberlastet: { grenze: number };
  nicht_bereit: { hinweis?: string };
  pausiert: { hinweis?: string };
  gestoppt: { hinweis?: string };
  // Form nach SolidCraft tools.rs: welcher Schritt (index, befehl, kuerzel und text seines Fehlers, die offene Frage
  // kurz), ob zurückgesetzt wurde (sonst grund: „Der Nutzer hat übernommen“), wie viele Schritte angewendet blieben bzw. nie
  // liefen; bei pruefe ist und soll
  stapel_fehler: { index: number; befehl?: string; kuerzel?: string; text: string; anforderung?: AnforderungBild; zurueckgesetzt: boolean; grund?: string; angewendet: number; nichtGelaufen: number; stand?: number; ist?: unknown; soll?: unknown };
  version: { app?: string; protokoll: number; erwartet: number; hinweis?: string };
  mehrdeutig: { name: string; kandidaten: { id: string; name: string; art: string }[] };
}

// error-Objekt einer Antwort; verteilt über die Kürzel, also an data.code unterscheidbar
export type FernFehlerObjekt<K extends FernFehlerCode = FernFehlerCode> = K extends FernFehlerCode
  ? { code: (typeof FEHLER)[K]; message: string; data: FehlerDaten[K] & { code: K } }
  : never;

// ── JSON-RPC-Hülle ───────────────────────────────────────────────────────────────────────────────────────

export type FernId = number | string; // Zahl oder Text ≤ 256 Zeichen; 1 und "1" sind verschiedene Aufrufe
export interface FernMeta {
  zeitlimitMs?: number; // > 0; der Transport kappt bei maxZeitlimitMs
}
export interface FernAnfrage<M extends Methode = Methode> {
  jsonrpc: "2.0";
  id: FernId;
  method: M;
  params?: Params<M> & { _meta?: FernMeta };
}
export interface FernAntwortOk<M extends Methode = Methode> {
  jsonrpc: "2.0";
  id: FernId;
  result: Ergebnis<M>;
}
export interface FernAntwortFehler {
  jsonrpc: "2.0";
  id: FernId | null; // null: die Anfrage war nicht lesbar
  error: FernFehlerObjekt;
}
// Benachrichtigung (ohne id, ohne Antwort): bricht einen offenen Aufruf dieser Verbindung ab
export const ABBRECHEN_METHODE = "$/abbrechen";
export interface FernAbbrechen {
  jsonrpc: "2.0";
  method: typeof ABBRECHEN_METHODE;
  params: { id: FernId };
}

// ── Bausteine der Params ─────────────────────────────────────────────────────────────────────────────────

const zahl = z.number().finite();
export const Vec3 = z.tuple([zahl, zahl, zahl]);
const Richtung = Vec3.refine((v) => Math.hypot(v[0], v[1], v[2]) > 1e-9, "Richtung darf nicht 0 sein");
const Bereich = z.tuple([zahl, zahl]).refine(([von, bis]) => von <= bis, "Bereich [von, bis] braucht von ≤ bis");
// Objekt- oder Regions-Id („o…“, „region:<Ebene>:<Nr>“)
const Id = z.string().min(1).max(256);
const Ids = z.array(Id).max(PARAM_GRENZEN.ids);
// v2: Objekt über Id oder eindeutigen Namen (mehrdeutig → Fehler mit Kandidaten); Regionen nur über ihre Id
export const ObjRef = z.string().min(1).max(256).describe("Objekt-Id oder eindeutiger Name");
const ObjRefs = z.array(ObjRef).max(PARAM_GRENZEN.ids);
const Tag = z.number().int().positive();
const Stand = z.number().int().min(0).describe("Erwarteter Stand aus szene.lesen; passt er nicht mehr, kommt stand_veraltet und nichts ändert sich");
const STEUERZEICHEN = /[\u0000-\u001f\u007f]/;
const istAbsolut = (p: string) => p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p);

// Endung wie path.extname: ohne Punkt im Namen (oder nur am Anfang) keine
export function endungVon(pfad: string): string {
  const name = pfad.split(/[\\/]/).pop() ?? "";
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i).toLowerCase() : "";
}
export const Pfad = (zweck: DateiZweck) =>
  z
    .string()
    .min(1)
    .max(4096)
    .refine((p) => !STEUERZEICHEN.test(p), "Pfad enthält Steuerzeichen")
    .refine((p) => (ENDUNGEN[zweck] as readonly string[]).includes(endungVon(p)), `Endung muss ${ENDUNGEN[zweck].join(", ")} sein`)
    .describe(`Dateipfad (${ENDUNGEN[zweck].join("/")}): absolut, „~/…“ oder relativ zum Arbeitsordner (cwd aus hallo)`);

// art „element“ = Punkt oder Element einer Skizze (tag = seine Nummer im Skizzenmodell)
export const Teilauswahl = z.strictObject({ objekt: Id, art: z.enum(["flaeche", "kante", "element"]), tag: Tag });
export type Teilauswahl = z.infer<typeof Teilauswahl>;

export const FLAECHEN_TYPEN = ["eben", "zylinder", "kegel", "kugel", "torus", "bspline", "sonstige"] as const;
export const KANTEN_TYPEN = ["linie", "kreis", "ellipse", "bspline", "sonstige"] as const;
export type FlaechenTyp = (typeof FLAECHEN_TYPEN)[number];
export type KantenTyp = (typeof KANTEN_TYPEN)[number];
export const ELEMENT_TYPEN = ["linie", "kreis", "bogen", "punkt", "bedingung", "mass"] as const; // Skizzenelemente (punkt = Skizzenpunkt); Bedingungen und Maße nur mit typ
export type ElementTyp = (typeof ELEMENT_TYPEN)[number];

// Filter für teile.suchen – alle Angaben zugleich (UND), Werte in Welt-mm/Grad. Geprüft wird je Teil an seiner
// Mitte (Fläche: Schwerpunkt; Kante: Mitte), `z` bei Kanten an beiden Endpunkten. `extrem` wirkt zuletzt: es
// bleiben die Teile, deren Mitte am weitesten in diese Richtung liegt (± toleranz): oben = +Z, unten = −Z,
// vorne = −Y, hinten = +Y, links = −X, rechts = +X.
// Additiv: Rollen, Knick der Kanten (konvex/konkav/glatt), Nachbarschaft, Löcher, Länge, Fläche,
// Achsrichtung, das nächste Teil zu einem Punkt, nicht/oder und eine Sortierung. Nachbarschaft, Knick und Löcher
// rechnet topologie.ts aus dem Netz. Reihenfolge der Auswertung: je Teil alle Angaben, oder (Vereinigung), nicht
// (Ausschluss) – dann extrem, naechsteZu, sortieren.
export const ROLLE_MUSTER = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;
const RollenName = z.string().min(1).max(64).regex(ROLLE_MUSTER, "Rolle wie „oben“, „deckel-aussen“ oder „bohrung-1.wand“");
const RollenWahl = z.union([RollenName, z.array(RollenName).min(1).max(50)]);
export const KNICK_GRAD = 10; // ab diesem Knickwinkel ist eine Kante konvex (+) bzw. konkav (−), darunter glatt
export const NAECHSTE_MM = 1; // naechsteZu: so weit darf der Punkt höchstens vom Teil entfernt liegen
export const SORTIERUNGEN = ["tag", "z", "flaeche", "laenge", "abstand"] as const;
export interface TeilFilter {
  typ?: FlaechenTyp | KantenTyp | ElementTyp;
  normale?: Vec3;
  winkelToleranz?: number;
  z?: number | [number, number];
  in?: { min: Vec3; max: Vec3 };
  radius?: number | [number, number];
  richtung?: Vec3;
  extrem?: "oben" | "unten" | "vorne" | "hinten" | "links" | "rechts";
  toleranz?: number;
  rolle?: string | string[];
  kante?: "konvex" | "konkav" | "glatt";
  angrenzend?: TeilBezug | { rolle: string | string[] };
  loch?: boolean;
  laenge?: number | [number, number];
  flaeche?: number | [number, number];
  achse?: Vec3;
  naechsteZu?: Vec3;
  nicht?: TeilFilter;
  oder?: TeilFilter[];
  sortieren?: (typeof SORTIERUNGEN)[number];
  regel?: string; // Skizze – Art der Bedingung bzw. des Maßes (tangential, laenge …)
}
export const TeilFilter: z.ZodType<TeilFilter> = z.strictObject({
  typ: z.enum([...FLAECHEN_TYPEN, ...KANTEN_TYPEN, "bogen", "punkt", "bedingung", "mass"]).optional().describe("Flächentyp (eben, zylinder …), Kantentyp (linie, kreis …) bzw. Skizze (linie, kreis, bogen, punkt, bedingung, mass) – passend zu art"),
  regel: z.string().max(40).optional().describe("Skizze: Art der Bedingung/des Maßes (tangential, laenge …)"),
  normale: Richtung.optional().describe("Nur ebene Flächen, deren Außennormale (Welt) höchstens winkelToleranz abweicht"),
  winkelToleranz: z.number().min(0).max(90).optional().describe("Grad, Standard 1"),
  z: z.union([zahl, Bereich]).optional().describe("Höhe in mm oder [von, bis]: Flächen an der Mitte, Kanten an beiden Endpunkten"),
  in: z.strictObject({ min: Vec3, max: Vec3 }).optional().describe("Mitte liegt im Quader (Welt)"),
  radius: z.union([zahl.positive(), Bereich]).optional().describe("Kreiskanten bzw. Zylinder-/Kegel-/Kugelflächen mit diesem Radius (oder [von, bis])"),
  richtung: Richtung.optional().describe("Linienkanten parallel zu dieser Richtung (beide Orientierungen)"),
  extrem: z.enum(["oben", "unten", "vorne", "hinten", "links", "rechts"]).optional().describe("Nur die äußersten Teile in dieser Richtung, z. B. oben = oberste Fläche"),
  toleranz: z.number().positive().max(10).optional().describe("mm, Standard 0,001"),
  rolle: RollenWahl.optional().describe("Flächen dieser Rolle(n), z. B. „deckel-aussen“ (objekt_info zeigt die Rollen)"),
  kante: z.enum(["konvex", "konkav", "glatt"]).optional().describe(`Kanten nach Knick der Nachbarflächen: > +${KNICK_GRAD}° konvex (Außenkante), < −${KNICK_GRAD}° konkav (Innenecke), sonst glatt`),
  get angrenzend() {
    return z.union([TeilBezug, z.strictObject({ rolle: RollenWahl })]).optional().describe("Kanten an dieser Fläche bzw. Flächen an dieser Kante (oder neben dieser Fläche) – desselben Objekts");
  },
  loch: z.boolean().optional().describe("Bohrungen: konkave Zylinder/Kegel und ihre Kreiskanten (false: alles andere)"),
  laenge: z.union([zahl.positive(), Bereich]).optional().describe("Kanten mit dieser Länge in mm (oder [von, bis])"),
  flaeche: z.union([zahl.positive(), Bereich]).optional().describe("Flächen mit diesem Inhalt in mm² (oder [von, bis])"),
  achse: Richtung.optional().describe("Zylinder, Kegel und Kreiskanten mit dieser Achsrichtung (beide Orientierungen)"),
  naechsteZu: Vec3.optional().describe(`Genau ein Teil: das nächste zu diesem Punkt (höchstens ${NAECHSTE_MM} mm entfernt, sonst nicht_gefunden)`),
  get nicht() {
    return TeilFilter.optional().describe("Ohne die Teile, die dieser Filter trifft");
  },
  get oder() {
    return z.array(TeilFilter).min(1).max(10).optional().describe("Teile, die einer dieser Filter trifft");
  },
  sortieren: z.enum(SORTIERUNGEN).optional().describe("tag (Standard: je Objekt nach Tag) · z (unten zuerst) · flaeche/laenge (größte zuerst) · abstand (Mitte zum Ursprung, nächste zuerst)"),
});

// Bezug auf Flächen/Kanten: ein Tag, mehrere Tags eines Objekts (Kurzform statt vieler Einzelobjekte) oder
// eine Abfrage – ohne objekt über alle sichtbaren Körper; anzahl prüft die Trefferzahl (sonst nicht_gefunden). Tags
// gelten bis zur nächsten Änderung des Objekts, Abfragen werden beim Aufruf frisch ausgewertet. Dazu Flächen über
// Rollen ({objekt, rolle}) – die Rollen eines Objekts zeigt objekt.info.
// dazu Skizzenelemente ({objekt: skizze, art: "element", tag | tags | filter}) – Punkte und Elemente
const TeilArt = z.enum(["flaeche", "kante", "element"]);
const Anzahl = z.union([z.number().int().min(0), z.tuple([z.number().int().min(0), z.number().int().min(0)])]);
export type TeilBezug =
  | { objekt: string; art: "flaeche" | "kante" | "element"; tag: number }
  | { objekt: string; art: "flaeche" | "kante" | "element"; tags: number[] }
  | { objekt?: string; art: "flaeche" | "kante" | "element"; filter: TeilFilter; anzahl?: number | [number, number] }
  | { objekt: string; rolle: string | string[] };
export const TeilBezug: z.ZodType<TeilBezug> = z.union(
  [
    z.strictObject({ objekt: ObjRef, art: TeilArt, tag: Tag }),
    z.strictObject({ objekt: ObjRef, art: TeilArt, tags: z.array(Tag).min(1).max(PARAM_GRENZEN.ids) }),
    z.strictObject({ objekt: ObjRef.optional(), art: TeilArt, get filter() { return TeilFilter; }, anzahl: Anzahl.optional().describe("Trefferzahl oder [von, bis] – sonst Fehler") }),
    z.strictObject({ objekt: ObjRef, rolle: RollenWahl.describe("Flächen dieser Rolle(n)") }),
  ],
  { error: "Teil: {objekt, art, tag} · {objekt, art, tags: [..]} · {objekt?, art, filter: {…}, anzahl?} · {objekt, rolle}" },
);
// Auswahl, die ein Aufruf vorher setzt (ersetzt die bisherige; ein eigener Auswahl-Schritt im Verlauf)
export const AuswahlVorgabe = z.strictObject({
  objekte: ObjRefs.optional().describe("Objekte (Id oder Name) bzw. Regions-Ids"),
  teile: z.array(TeilBezug).max(PARAM_GRENZEN.ids).optional().describe("Flächen/Kanten: {objekt, art, tag}, {objekt, art, tags} oder {objekt?, art, filter}"),
});
export type AuswahlVorgabe = z.infer<typeof AuswahlVorgabe>;

// ── Messen (Feldnamen nach SolidCraft „measure items“) ──
// Ziel: ein ganzes Objekt, ein Punkt (Welt), ein Punkt auf einem Objekt (Wand: von dort nach innen) oder genau ein
// Teil (Tag, Abfrage mit genau einem Treffer, Rolle mit genau einer Fläche)
export type MessZiel = { objekt: string } | { punkt: Vec3 } | { objekt: string; punkt: Vec3 } | TeilBezug;
export const MessZiel: z.ZodType<MessZiel> = z.union(
  [z.strictObject({ objekt: ObjRef }), z.strictObject({ punkt: Vec3 }), z.strictObject({ objekt: ObjRef, punkt: Vec3.describe("Punkt auf dem Objekt (Welt)") }), TeilBezug],
  { error: "Messziel: {objekt} · {punkt: [x,y,z]} · {objekt, punkt} · ein Teil {objekt, art, tag | filter} · {objekt, rolle}" },
);
export const MESS_ARTEN = ["auto", "abstand", "winkel", "wand", "ueberlappung"] as const;
const MessFelder = {
  a: MessZiel,
  b: MessZiel.optional(),
  art: z.enum(MESS_ARTEN).optional().describe("auto (Standard) · abstand · winkel · wand (Wandstärke von a nach innen) · ueberlappung (zwei Körper: gemeinsames Volumen)"),
};
export const messRegeln = (p: { a: MessZiel; b?: MessZiel; art?: (typeof MESS_ARTEN)[number] }, ctx: z.RefinementCtx) => {
  if (p.art === "wand" && p.b !== undefined) ctx.addIssue({ code: "custom", message: "wand misst von a nach innen – ohne b", path: ["b"] });
  if (p.art === "wand" && (isObjektZiel(p.a) || ("punkt" in p.a && !("objekt" in p.a)))) ctx.addIssue({ code: "custom", message: "wand braucht {objekt, punkt} oder eine Fläche", path: ["a"] });
  if ((p.art === "abstand" || p.art === "winkel" || p.art === "ueberlappung") && p.b === undefined) ctx.addIssue({ code: "custom", message: `${p.art} braucht b`, path: ["b"] });
  if (p.art === "ueberlappung" && !(isObjektZiel(p.a) && p.b !== undefined && isObjektZiel(p.b))) ctx.addIssue({ code: "custom", message: "ueberlappung braucht zwei Körper {objekt}", path: ["a"] });
  if (p.b === undefined && "punkt" in p.a && !("objekt" in p.a)) ctx.addIssue({ code: "custom", message: "ein Punkt allein misst nichts – b angeben", path: ["b"] });
};
export const MessAuftrag = z.strictObject(MessFelder).superRefine(messRegeln);
// messen selbst: dazu detail (kurz: gerundet wie alle Kurzformen)
export const MessenParams = z.strictObject({ ...MessFelder, detail: z.enum(["kurz", "voll"]).optional().describe("kurz oder voll – CLI/MCP: Standard kurz") });
const isObjektZiel = (x: MessZiel) => "objekt" in x && Object.keys(x).length === 1;
export type MessAuftrag = z.infer<typeof MessAuftrag>;


export const VOREINSTELLUNGEN = ["iso", "vorne", "hinten", "links", "rechts", "oben", "unten"] as const;
export type Voreinstellung = (typeof VOREINSTELLUNGEN)[number];
const Voreinstellung = z.enum(VOREINSTELLUNGEN);
const Einpassen = z.union([z.boolean(), Ids.min(1)]).describe("true = auf alle sichtbaren Objekte, Liste = auf diese Ids");

// ── Prüfbild ──
const Kamera = z.strictObject({ position: Vec3.describe("Kameraposition (Welt-mm)"), ziel: Vec3.describe("Blickziel (Welt-mm)") }).refine((k) => Math.hypot(k.position[0] - k.ziel[0], k.position[1] - k.ziel[1], k.position[2] - k.ziel[2]) > 1e-6, "position und ziel fallen zusammen");
export const Gelenk = z.strictObject({ satz: ObjRef.describe("Ein Teil des Scharniers (Grundteil oder Klappe)"), winkel: z.number().min(-360).max(360).describe("Grad – positiv öffnet die Klappe (hebt sie an)") });
export const Schnitt = z.union([
  z.strictObject({ achse: z.enum(["x", "y", "z"]), wert: zahl.describe("mm"), behalten: z.enum(["unter", "ueber"]).optional().describe("unter (Standard): was unterhalb des Werts liegt, bleibt") }),
  z.strictObject({ ebene: ObjRef.describe("Konstruktionsebene; es bleibt, was hinter ihr liegt (gegen die Normale)"), behalten: z.enum(["unter", "ueber"]).optional() }),
]);
export const Kachel = z
  .strictObject({ ansicht: z.enum(VOREINSTELLUNGEN).optional(), kamera: Kamera.optional(), gelenk: Gelenk.optional(), schnitt: Schnitt.optional() })
  .refine((k) => !(k.ansicht && k.kamera), "ansicht oder kamera, nicht beides");
export const Hervorheben = z.array(z.union([TeilBezug, z.strictObject({ objekt: ObjRef })])).min(1).max(50);

// „netz“ (Schema 2.1): Netzkörper mit inhaltsadressiertem Netz-Ref – im Fern-Abbild vorerst nur Art und
// Grunddaten; netzeigene Angaben (Dreiecke, Import) kommen später additiv dazu
export const OBJEKT_ARTEN = ["koerper", "flaeche", "kurve", "ebene", "instanz", "mass", "netz", "skizze"] as const;
export type ObjektArt = (typeof OBJEKT_ARTEN)[number];
export const BEFEHL_GRUPPEN = ["kurven", "konstruktion", "koerper", "flaechen", "bearbeiten", "transform", "messen", "druck", "datei", "ansicht", "auswahl", "erzeuger"] as const;
export type BefehlGruppe = (typeof BEFEHL_GRUPPEN)[number];
export type Braucht = "koerper" | "flaeche" | "kante" | "kurve" | "region";

// ── Skript-Antworten ─────────────────────────────────────────────────────────────────────────────────────
// Eine Antwort beantwortet die jeweils offene Anforderung des Befehls-Rahmens wie ein Nutzer. Abbildung auf
// `Antwort` in rahmen.ts:
//   { punkt, objekt?, tag?, normale?, fang? } → { art: "punkt", punkt: { p: punkt, objekt, tag, normale, fang } }
//   { werte }                                 → { art: "werte", werte }   (null = Feld leer, siehe unten)
//   { wahl, gruppe? }                         → { art: "wahl", wert: wahl, gruppe }
//   { fertig: true }                          → { art: "fertig" }
//   { achse }                                 → { art: "achse", achse }
//   { feld, wert }                            → wie „feld=wert“ (Regel 3b), wert als Zahl, Text oder true/false
//                                                (Text für Zahl/Schalter wird wie die Kurzschrift gelesen, 1/0 = an/aus)
//   { text }                                  → wie "\"text\"" (Regel 2b)
//   Zahl n                                    → { art: "werte", werte: [n] }
//   Text                                      → Kurzschrift:
//
// Felder: „Zahlenfelder der Leiste“ sind die Felder mit art zahl (oder ohne art) und ort leiste (oder ohne
// ort) – nur sie nehmen Zahlen der Reihe nach ("40 20"). Das „Textfeld der Leiste“ ist das erste Feld mit art text
// in der Leiste. Alle anderen Felder (regler, schalter, datei, weitere Textfelder, Felder der Seite) setzt man
// einzeln mit „feld=wert“. Die Kurzschrift tut, was die Oberfläche bei derselben Eingabe schickt.
//
// Kurzschrift, gegen die offene Anforderung ausgelegt, in dieser Reihenfolge (die Klammer sagt, was die
// Anforderung erlauben muss – sonst antwort_passt_nicht mit art "form"):
//  1. "" · "fertig" · "enter" · "ok"                                   → fertig   (fertigErlaubt)
//  2. "@x,y,z" · "@x,y" (z = 0) · "@x,y,z|objekt" · "@x,y,z|objekt|tag" → punkt    (punkt)
//     Welt-mm mit Dezimalpunkt, Trenner Komma (Leerzeichen erlaubt); objekt = Objekt- oder Regions-Id
//  2b. "\"Text\"" (in doppelten Anführungszeichen, JSON-Escapes erlaubt) → text  (Textfeld der Leiste)
//  3. "gruppe=wert" (Gruppen-Id = Optionswert)                          → wahl     (Gruppe und Option vorhanden)
//  3b. "feld=wert" (Feld-Id oder -Name, normiert wie die Suche; nur wenn keine Gruppe so heißt):
//     Zahlenfeld der Leiste "breite=40"   → werte: wie in dieses Feld tippen und Enter, die übrigen wie angezeigt
//     Textfeld der Leiste   "text=\"Hallo\"" → text
//     sonst                  "hoehe=12" · "kursiv=an" · "schrift=\"/pfad/x.ttf\"" → feld
//     Zahlen wie in Regel 5 (min/max des Feldes gelten; „_“ = leer: im Zahlenfeld der Leiste wie Regel 5, sonst
//     sein `leer`), Text in Anführungszeichen (ohne: der Rest bis zum Ende), Schalter an/aus · ein/aus · ja/nein ·
//     true/false · 1/0. Was beim Befehl ankommt, entscheidet feldAntwort (rahmen.ts) – wie für die Oberfläche.
//  4. "x" · "y" · "z"                                                   → achse    (achsen)
//  5. Zahlen, nur wenn die Anforderung Zahlenfelder in der Leiste hat: "40 20" · "40;20" · "2,5" · "40/2" · "1cm" · "_ 5"
//                                                                       → werte    (1 ≤ Anzahl ≤ Zahlenfelder)
//     Trenner Leerraum oder „;“, Komma = Dezimalkomma, Ausdrücke und Einheiten wie zahlLesen (rahmen.ts);
//     „_“ = Feld leer → dessen `leer`. Wie die Befehlsleiste: ein leeres Feld ohne `leer` ist nur am Ende
//     erlaubt (die Liste wird dort gekürzt), sonst passt die Antwort nicht. Getippte Zahlen müssen in min/max
//     ihres Feldes liegen.
//  6. sonst eine Option: Wert, Name oder Taste, normiert wie die Befehlssuche (klein, ohne Umlaute/Satzzeichen),
//     über `wahl` und alle `gruppen` eindeutig – sonst passt nicht (der Grund nennt „gruppe=wert“).
// Die Gleichheitsregel der Oberfläche (Enter mit unveränderten Werten = fertig) gilt für Skripte nicht: „fertig“
// beendet; „breite=40“ bei schon 40 macht der Rahmen nicht zu „fertig“.
// Punkte: `normale` (Welt) fehlt bei objekt+tag → die Oberfläche ergänzt sie aus der Fläche, wenn sie kann.
// `fang` wird wie ein Fang der Ansicht durchgereicht; hat die Anforderung `fang` und passt er nicht hinein →
// passt nicht (form). Ohne `fang` ist es ein freier Klick – ob der Befehl ihn nimmt, entscheidet er (Ablehnung).
export const PunktAntwort = z
  .strictObject({
    punkt: Vec3.describe("Punkt in Welt-mm"),
    objekt: Id.optional().describe("Getroffenes Objekt (Objekt- oder Regions-Id)"),
    tag: Tag.optional().describe("Getroffene Fläche/Kante des Objekts"),
    normale: Richtung.optional().describe("Flächennormale am Treffer (Welt)"),
    fang: z.string().min(1).max(40).optional().describe("Fangart wie in anforderung.fang, z. B. „Zentrum“"),
  })
  .refine((a) => a.tag === undefined || a.objekt !== undefined, { error: "tag braucht objekt", path: ["tag"] });
export const WerteAntwort = z.strictObject({
  werte: z.array(zahl.nullable()).min(1).max(PARAM_GRENZEN.werte).describe("Zahlen für die Felder der Reihe nach; null = Feld leer"),
});
export const WahlAntwort = z.strictObject({
  wahl: z.string().min(1).max(100).describe("Optionswert (oder Name/Taste)"),
  gruppe: z.string().min(1).max(100).optional().describe("Id der Optionsgruppe"),
});
export const FertigAntwort = z.strictObject({ fertig: z.literal(true) });
export const AchseAntwort = z.strictObject({ achse: z.enum(["x", "y", "z"]) });
export const FeldAntwort = z.strictObject({
  feld: z.string().min(1).max(100).describe("Feld-Id oder -Name aus anforderung.felder"),
  wert: z.union([zahl, z.string().max(PARAM_GRENZEN.textMax), z.boolean()]).describe("Zahl (zahl/regler), Text bzw. Pfad (text/datei) oder true/false (schalter)"),
});
export const TextAntwort = z.strictObject({ text: z.string().max(PARAM_GRENZEN.textMax).describe("Text für das Textfeld der Leiste, wie getippt und Enter") });
export const SkriptAntwort = z
  .union([z.string().max(1000), zahl, PunktAntwort, WerteAntwort, WahlAntwort, FertigAntwort, AchseAntwort, FeldAntwort, TextAntwort], {
    error: "Antwort: Kurzschrift-Text („@x,y,z“, „40 20“, „gruppe=wert“, „feld=wert“, „\"Text\"“, „fertig“ …), Zahl, {punkt}, {werte}, {wahl, gruppe?}, {fertig:true}, {achse}, {feld, wert} oder {text}",
  })
  .describe("Antwort auf die offene Frage des Befehls: „@x,y,z“ Punkt, „40 20“ Zahlen, „_“ Feld leer, „x“ Achse, „gruppe=wert“ oder Optionsname, „feld=wert“ ein Feld, „\"Text\"“ Text, „fertig“ = Enter");
export type SkriptAntwort = z.infer<typeof SkriptAntwort>;
export const Antworten = z.array(SkriptAntwort).max(PARAM_GRENZEN.antworten);

// ── Abbilder (Ergebnisse) ────────────────────────────────────────────────────────────────────────────────

export type Vec3 = [number, number, number];
export type Matrix4 = number[]; // 16 Werte, spaltenweise wie three.js; affin (letzte Zeile 0 0 0 1)
export type FernQuelle = "nutzer" | "fern"; // = Quelle in rahmen.ts

export interface EbeneBild {
  ursprung: Vec3;
  normale: Vec3; // Einheitsvektor
  xRichtung: Vec3;
}

// Objekt der Szene, ohne Handle. Felder je Art: koerper druckbar/erzeuger · flaeche erzeuger ·
// kurve erzeuger/ebene · ebene ebene/groesse · instanz komponente · mass mass
export interface ObjektBild {
  id: string;
  art: ObjektArt;
  name: string;
  sichtbar: boolean;
  gesperrt: boolean;
  platzierung: Matrix4;
  gruppe?: string;
  farbe?: string; // #rrggbb
  druckbar?: boolean; // in der App „Im Export“ (Körper und Netzkörper)
  darstellung?: "quader" | "konvex"; // 1.1: als Hüllkörper gezeigt (objekt.aendern {darstellung})
  herkunft?: { datei: string; pfad?: string[]; bearbeitet?: true }; // 1.1: aus einem Import (Baugruppen-Pfad)
  erzeuger?: ErzeugerBild; // fehlt nach Direktbearbeitung
  ebene?: EbeneBild;
  groesse?: number;
  // Additiv: Bezug einer Konstruktionsebene (folgt einer Fläche, dem Bett, einer Ebene, zwei Flächen oder einer
  // Kante) und ob sie verwaist ist (Lage eingefroren)
  bezug?: { art: "flaeche" | "bett" | "ebene" | "mitte" | "winkel"; ziele: { objekt: string; tag?: number; rolle?: string }[]; versatz?: number; winkel?: number };
  verwaist?: true;
  komponente?: string;
  mass?: { art: "abstand" | "radius" | "durchmesser" | "winkel" | "laenge"; wert: number; ziele: { objekt: string; tag?: number; punkt?: Vec3 }[] };
}

// Erzeuger eines Objekts (schema.ts `Erzeuger`): Art, Version, Parameter (Listen als JSON-Text). Die übrigen Felder
// wachsen mit dem Persistenzvertrag der Erzeuger additiv mit und fehlen bei älteren Objekten.
export interface ErzeugerBild {
  art: string;
  version: number;
  parameter: Record<string, number | string | boolean | Vec3>;
  satz?: { id: string; rolle: string; partner: string[] }; // Satz/Paar/Serie (Gehäuse: Boden + Deckel)
  bezugsFlaechen?: { tag: number; rolle: string }[]; // Flächen-Tag → Bezugsrolle für Merkmale
  vonHand?: true; // Druckhilfe von Hand bearbeitet: „Neu berechnen“ fragt nach
}

// Geschlossener Bereich aus Kurven einer Ebene (abgeleitet, nicht gespeichert). Die Id gilt, bis sich die
// Kurven dieser Ebene ändern – vor dem Hochziehen neu lesen oder besser die Kurve auswählen.
export interface RegionBild {
  id: string; // „region:<Ebene>:<Nr>“
  ebene: EbeneBild;
  kurven: string[]; // Objekt-Ids der Kurven dieser Ebene
}

export interface AuswahlBild {
  objekte: string[]; // Objekt- und Regions-Ids
  teile: Teilauswahl[];
}

// Nächster Schritt für Rückgängig bzw. Wiederholen (Name wie im Menü) – null: keiner
export interface VerlaufBild {
  kannZurueck: boolean;
  kannVor: boolean;
  zurueck: string | null;
  vor: string | null;
  stand: number;
}

export interface ProjektBild {
  name: string;
  pfad: string | null; // null: noch nie gespeichert
  ungespeichert: boolean;
}

// Welt statt Druckbett (v2): Grundebene Z = 0, unendlich, Raster in mm (fein und grob) wie in der Ansicht
export interface WeltBild {
  raster: number;
  rasterGrob: number;
}
export const WELT: WeltBild = Object.freeze({ raster: 10, rasterGrob: 50 });

export interface KameraBild {
  position: Vec3;
  ziel: Vec3;
  oben: Vec3;
  fov: number; // Grad, senkrecht
  ansicht?: Voreinstellung; // nur wenn die Kamera genau so steht
}

export interface BefehlLaufBild {
  id: string;
  name: string;
  quelle: FernQuelle;
}

export interface FeldBild {
  name: string; // „Breite“
  einheit?: "mm" | "°" | "×";
  wert?: number; // zahl/regler: Vorgabe bzw. aktueller Wert
  leer?: number; // gilt, wenn das Feld leer bleibt („_“ bzw. null)
  platzhalter?: string; // z. B. „durch“
  id?: string; // für „id=wert“ bzw. { feld: id } (fehlt: der Name)
  art?: FeldArt; // zahl (fehlt) · text · schalter · regler · datei
  text?: string; // text/datei: aktueller Text bzw. Pfad
  an?: boolean; // schalter: aktueller Zustand
  ort?: "leiste" | "seite"; // fehlt = leiste; nur Zahlenfelder der Leiste nehmen „40 20“
  abschnitt?: string; // Überschrift im Panel
  min?: number;
  max?: number;
  schritt?: number;
  startwert?: number; // fester Startwert des Feldes (Anzeige + Zurücksetzen; vormals profilwert)
  endungen?: string[]; // datei: erlaubte Endungen
  dialog?: { titel: string; endungen: string[] }; // datei: Dateidialog der Oberfläche (Knopf „Wählen …“)
}
export interface WahlOptionBild {
  wert: string; // kommt als Antwort zurück
  name: string;
  taste?: string;
  an?: boolean; // gerade gewählt (fehlt = nein)
  hinweis?: string;
  gesperrt?: boolean; // sichtbar, aber nicht wählbar – gewählt antwortet der Befehl mit einer Ablehnung
}
export interface WahlGruppeBild {
  id: string; // für „gruppe=wert“ bzw. { wahl, gruppe }
  name: string;
  taste?: string;
  optionen: WahlOptionBild[]; // genau eine `an`
}
export interface InfoZeileBild {
  name?: string;
  wert: string;
}

// Offene Frage eines Befehls (Anforderung in rahmen.ts, ohne Funktionen). Leere Listen statt fehlender Felder.
export interface AnforderungBild {
  befehl: string; // Befehls-Id
  quelle: FernQuelle; // wer den Befehl gestartet hat
  hinweis: string; // Hinweiszeile: was jetzt zu tun ist
  punkt: boolean; // ein Punkt beantwortet sie
  felder: FeldBild[]; // Zahlenfelder der Leiste nehmen „40 20“, alle anderen „id=wert“ (leer = keine)
  fertigErlaubt: boolean; // „fertig“ (Enter) beantwortet sie
  achsen: boolean; // „x“/„y“/„z“ beantworten sie
  wahl: WahlOptionBild[]; // Optionen ohne Gruppe
  gruppen: WahlGruppeBild[];
  info: InfoZeileBild[]; // Zusatz (errechnete Maße, Norm-Quelle)
  fang?: string[]; // erlaubte Fangarten; fehlt = alle
  basis?: Vec3; // Bezugspunkt (z. B. erste Ecke)
  achse?: { ursprung: Vec3; richtung: Vec3 }; // Punkte werden auf diese Gerade gezogen
  abgelehnt?: { grund: string }; // die letzte Antwort passte nicht, die Frage gilt weiter
  rueckgaengig?: string; // Option aus `wahl`, die in der App Strg+Z auslöst (z. B. „zurueck“)
  beispiel: string[]; // Kurzschrift, die jetzt passt, z. B. ["@x,y,z", "<Breite> <Tiefe>", "fertig", "typ=senkkopf"]
}

// Ergebnis eines Befehlslaufs (LaufErgebnis in rahmen.ts)
export interface LaufBild {
  daten?: Record<string, unknown>;
  status: "fertig" | "abgebrochen" | "fehler" | "ueberholt";
  schritte: string[]; // übernommene Verlaufsschritte (leer: nichts geändert, z. B. Messen)
  meldung?: string;
  grund?: string; // bei abgebrochen: AbbruchDurch
  code?: string; // bei fehler: Kern-Fehlercode, „nicht_gebaut“, „unbekannt“
  abgelehnt?: { grund: string }; // Ablehnung, nach der keine Frage mehr kam
}

export interface MeldungKurz {
  text: string;
  art: "info" | "warnung" | "fehler"; // warnung: übernommen, aber mit Vorbehalt (z. B. Scharnier schließt nur bis …)
}

// befehl.ausfuehren / befehl.antworten. Unterschiede (neu/geaendert/entfernt) gegenüber dem Zustand vor
// befehl.ausfuehren – über alle befehl.antworten dieses Laufs hinweg.
export interface BefehlErgebnis {
  status: "fertig" | "wartet"; // wartet: nur mit offenLassen, die offene Frage steht in `anforderung`
  befehl: string; // Befehls-Id
  lauf?: LaufBild; // bei „fertig“. Abgebrochen/Fehler ohne Schritte kommen als Fehler, nie hier.
  anforderung?: AnforderungBild; // bei „wartet“ (mit abgelehnt, wenn die letzte Antwort nicht passte)
  neu: string[];
  geaendert: string[];
  entfernt: string[];
  daten?: Record<string, unknown>;
  aliase?: Record<string, string>;
  objekte: ObjektBild[]; // neu, dann geändert
  regionen?: RegionBild[]; // nur wenn sich Kurven geändert haben: alle Regionen danach
  meldung?: MeldungKurz; // nur wenn der Befehl eine neue Meldung gesetzt hat (z. B. Messergebnis)
  verbraucht: number; // angenommene Antworten seit befehl.ausfuehren
  warnungen: string[]; // z. B. „2 Antworten nicht gebraucht“, verworfene Antworten nach einer Ablehnung
  auswahl: AuswahlBild;
  stand: number;
}

export interface SzeneBild {
  stand: number; // zählt jede Zustandsänderung; Projekt neu/öffnen setzt ihn nicht zurück
  projekt: ProjektBild;
  welt: WeltBild;
  objekte: ObjektBild[]; // Outliner-Reihenfolge
  regionen: RegionBild[];
  auswahl: AuswahlBild;
  verlauf: VerlaufBild;
  befehl: BefehlLaufBild | null; // läuft gerade (Nutzer oder Fern)
  anforderung: AnforderungBild | null;
  mehr?: boolean; // mit max: es gibt weitere Objekte (weiter.ab)
  weiter?: { ab: number };
}

// Flächen/Kanten wie FlaechenInfo/KantenInfo im Kern-Protokoll v2, in den gewählten Koordinaten
export interface FlaechenBild {
  tag: number;
  typ: FlaechenTyp;
  flaeche: number; // mm²
  mitte: Vec3;
  ebene?: EbeneBild; // bei „eben“, Normale nach außen
  achse?: { punkt: Vec3; richtung: Vec3; radius: number; halbwinkel?: number; kleinerRadius?: number };
  kugel?: { mitte: Vec3; radius: number };
  loch?: true; // konkaver Zylinder/Kegel (Bohrung) – aus dem Netz (topologie.ts)
  rollen?: string[]; // Rollen dieser Fläche (Erzeuger-Bezugsflächen, später Rollen der Befehle)
}
export interface KantenBild {
  tag: number;
  typ: KantenTyp;
  laenge: number;
  a: Vec3;
  b: Vec3;
  mitte: Vec3;
  kreis?: { mitte: Vec3; normale: Vec3; radius: number };
  flaechen?: number[]; // die angrenzenden Flächen (meist zwei; eine Naht: zweimal dieselbe)
  knick?: number; // Grad, + konvex, − konkav (Winkel der Flächennormalen an der Kantenmitte)
}
// Welt: Punkte und Richtungen mit der Platzierung umgerechnet, Längen/Radien × s, Flächen × s², Volumen × |det|
// (s = |det|^(1/3), genau bei gleichmäßiger Skalierung); min/max = achsparalleler Quader um die 8 umgerechneten
// Ecken (bei Drehung etwas zu groß)
export interface GeometrieBild {
  art: "koerper" | "flaeche" | "kurve" | "sonstige";
  volumen: number; // mm³
  flaeche: number; // mm²
  min: Vec3;
  max: Vec3;
  gueltig: boolean;
  koerper: number; // Anzahl Volumenkörper
  flaechenAnzahl: number;
  kantenAnzahl: number;
  flaechen?: FlaechenBild[]; // nur mit flaechen:true
  kanten?: KantenBild[]; // nur mit kanten:true
}
export interface ObjektInfoBild {
  objekt: ObjektBild;
  koordinaten: "welt" | "lokal";
  geometrie: GeometrieBild | null; // null: Objekt ohne Shape (Ebene, Instanz, Maß)
  // Additiv: Fangpunkte wie in der Ansicht (Körper und Kurven) – Ecke, Mitte, Zentrum mit Kanten-Tag
  fangpunkte?: { art: string; p: Vec3; tag: number }[];
  weiter?: { flaechen?: number; kanten?: number }; // mit flaechen/kanten {max, ab}: wo die nächste Seite beginnt
  // Additiv: Rollen (Name → Flächen), Merkmale, Netzkörper-Prüfung, Kurve, Erzeuger-Schema
  rollenVerloren?: string[];
  rollen?: { name: string; tags: number[] }[];
  merkmale?: { id: string; art: string; verwaist?: true }[];
  netz?: NetzInfoBild;
  kurve?: { laenge: number; geschlossen: boolean };
  schema?: Record<string, unknown>; // JSON-Schema der Erzeuger-Parameter (ohne interne)
  skizze?: SkizzenInfo; // Status, Freiheitsgrade, Elemente (Welt), Bedingungen, Maße, Konflikte, Modell
}
// objekt.info mit ids: { objekte: ObjektInfoBild[] } – kurz { objekte: ObjektInfoKurz[], stand }

// Netzkörper aus dem Netz-Prüfdienst: Volumen nur, wenn dicht; Selbstüberschneidungen nur mit detail voll
export interface NetzInfoBild {
  dreiecke: number;
  punkte: number;
  flaeche: number;
  volumen?: number; // mm³, nur dicht (sonst eine Näherung, die nichts taugt)
  dicht: boolean;
  offeneKanten: number;
  mehrfachKanten: number;
  falscheKanten: number;
  komponenten: number;
  selbstueberschneidungen?: number; // nur detail voll (Dreieckspaare, gedeckelt)
}

// ── Messen ──
// Ein Messziel im Ergebnis: was es ist und was man an ihm allein misst (Fläche: Inhalt, Mitte, Normale bzw. Achse und
// Ø; Kante: Länge, Ø; Körper: Volumen, Fläche, Hülle, Schwerpunkt; Punkt: der Punkt)
export interface MessTeilBild {
  was: "flaeche" | "kante" | "koerper" | "netz" | "punkt";
  objekt?: string;
  tag?: number;
  typ?: FlaechenTyp | KantenTyp;
  punkt?: Vec3;
  flaeche?: number;
  mitte?: Vec3;
  normale?: Vec3;
  radius?: number;
  durchmesser?: number;
  achse?: { punkt: Vec3; richtung: Vec3 };
  laenge?: number;
  volumen?: number;
  min?: Vec3;
  max?: Vec3;
  schwerpunkt?: Vec3;
}
export interface MessenBild {
  a: MessTeilBild;
  b?: MessTeilBild;
  abstand?: { min: number; von: Vec3; nach: Vec3; delta: Vec3 }; // kürzester Abstand (Kern, exakt)
  mitte?: { abstand: number; von: Vec3; nach: Vec3 }; // Mitte–Mitte: Achse/Kreismitte/Kugelmitte zu Achse, Ebene, Punkt
  winkel?: number; // Grad: Ebenen (Normalen) und Geraden (0…90 bei Geraden, 0…180 bei Ebenen)
  parallel?: true;
  kollision?: boolean; // zwei Körper: berühren oder durchdringen sich (Abstand 0)
  ueberlappung?: { volumen: number; min?: Vec3; max?: Vec3 }; // art ueberlappung: gemeinsames Volumen
  wand?: { wand: number; von: Vec3; nach: Vec3; gegen?: number; exakt?: true }; // art wand: von a nach innen
  stand: number;
}

// ── 1.1 Kollisionen ──
// Ein Befund: Kollision (Durchdringung dicker als die Toleranz) oder zu nah (Abstand unter dem Mindestabstand).
// von/nach: Punktpaar (zu nah: auf a bzw. b; Kollision: Anfang und Ende des tiefsten Abschnitts durch die Überlappung)
export interface KollisionsPaarBild {
  a: string;
  b: string;
  aName: string;
  bName: string;
  art: "kollision" | "nah";
  abstand: number; // 0 bei Kollision
  von: Vec3;
  nach: Vec3;
  tiefe?: number; // Kollision: Dicke der Überlappung (Netz; exakt mindestens 2·Volumen/Oberfläche des Kern-Schnitts)
  volumen?: number; // Kollision: gemeinsames Volumen (exakt aus dem Kern, sonst grob aus dem Netz)
  min?: Vec3; // Kollision: Bereich der Überlappung (exakt: Hülle des Kern-Schnitts)
  max?: Vec3;
  exakt?: true; // vom Kern bestätigt
}
export interface KollisionenBild {
  kollisionen: number;
  nah: number;
  beruehrungen: number; // ausgenommen (bis zur Toleranz)
  koerper: number; // geprüfte Teile
  paare: number; // nahe Paare nach der Breitphase
  ausgelassen?: { gruppe: number; gesperrt: number };
  exakt: number; // vom Kern bestätigte Paare
  unsicher?: number; // knappe Paare ohne Kern-Bestätigung (Budget, Kernfehler) – ihr Urteil stammt nur vom Netz
  dauerMs: number;
  befunde: KollisionsPaarBild[];
  ab?: number; // erste gezeigte Nummer (nur beim Blättern, ab > 0)
  weitere?: number; // nach den gezeigten (ab + max) noch übrig
  text?: string; // Bericht (text: true)
  stand: number;
}

// ── Prüfbild ──
export interface KachelBild {
  ansicht?: Voreinstellung | "aktuell";
  projektion: "ortho" | "perspektive";
  kamera: KameraBild;
  mmProPixel: number; // ortho: überall gleich; perspektive: am Blickziel
  x: number; // Lage im Bild (Pixel)
  y: number;
  breite: number;
  hoehe: number;
}
export interface AnzeigeBild {
  projektion: "ortho" | "perspektive";
  raster: boolean;
  lineal?: boolean;
  masse?: boolean;
  hervorgehoben?: number; // Teile bzw. Objekte, die gerade aufleuchten
  bisMs?: number; // so lange noch
  warnungen?: string[];
}
export interface ProtokollBild {
  datei: string; // mit „~“ für den Heimordner
  zeilen: string[]; // die neuesten zuletzt
  mehr?: true; // die Datei hat mehr passende Zeilen
}

export interface TeilTreffer {
  objekt?: string; // nur bei teile.suchen ohne objekt
  tag: number;
  typ: FlaechenTyp | KantenTyp | ElementTyp;
  mitte: Vec3; // Welt (Skizzenelement: Mitte der Linie bzw. des Bogens, Kreismitte, der Punkt selbst)
  flaeche?: number; // Flächen
  normale?: Vec3; // ebene Flächen
  laenge?: number; // Kanten
  a?: Vec3; // Kanten: Endpunkte
  b?: Vec3;
  radius?: number; // Kreiskanten, Zylinder/Kegel/Kugel
  art?: string; // Bedingung bzw. Maß einer Skizze – ihre Art, Bezüge und (Maß) Wert
  refs?: number[];
  wert?: number;
  getrieben?: true;
  vorschlag?: true; // Bedingung nur vorgeschlagen (blass, unwirksam bis bestätigt)
}
export interface TeileErgebnis {
  objekt?: string; // mit objekt im Aufruf
  art: "flaeche" | "kante" | "element";
  treffer: TeilTreffer[]; // höchstens `max`, sortiert nach Objekt (Szenenreihenfolge) und Tag
  tags: number[]; // die Tags dieser Seite (mit objekt; ohne: über alle Objekte)
  teile: { objekt: string; art: "flaeche" | "kante" | "element"; tags: number[] }[]; // fertig für auswahl.teile
  anzahl: number; // alle Treffer
  mehr: boolean; // es gab mehr Treffer als `max`
  weiter?: { ab: number };
  stand: number;
}

// Skript-Hilfe je Befehl (Befehl.skript in register.ts, gepflegt in src/befehle/skript.ts). Jedes Beispiel ist
// zugleich ein Test: Aufbau in frischer Szene, dann die Antworten, dann `erwartet` prüfen.
export interface SkriptBeispiel {
  aufbau?: { id: string; antworten: SkriptAntwort[]; auswaehlen?: boolean; auswahl?: AuswahlVorgabe }[]; // auswaehlen: neue Objekte wählen
  teile?: { art: "flaeche" | "kante" | "element"; filter: TeilFilter }; // am ersten neuen Objekt des Aufbaus auswählen
  antworten: SkriptAntwort[];
  parameter?: Record<string, unknown>;
  ergebnis: string; // in Worten, z. B. „Quader 60 × 40 × 5 mm“
  erwartet?: {
    neu?: number;
    geaendert?: number;
    entfernt?: number;
    volumen?: number; // Summe neu+geändert (Welt), ± 0,01 %
    meldung?: string;
    regionen?: number; // Regionen im Ergebnis (fehlt die Liste: 0) – geschlossen oder nicht
    min?: Vec3; // Hüllquader über neu+geändert (Welt, mm, ± 0,001) – Lage, Maße und Richtung
    max?: Vec3;
    ebene?: { ursprung: Vec3; normale: Vec3 }; // die neue bzw. geänderte Konstruktionsebene (± 1e-6)
  };
}
export interface SkriptHilfe {
  fern?: false; // nicht über befehl.ausfuehren (öffnet Dialoge …) …
  stattdessen?: string; // … sondern über diese Methode, z. B. "export.datei"
  vorher?: string; // nötige Auswahl in Worten, z. B. „Kanten auswählen (finden mit teile.suchen, wählen mit auswahl.setzen bzw. --teil)“
  ablauf: string[]; // je Anforderung eine Zeile, in Reihenfolge
  hinweise?: string[]; // z. B. „ohne Maus zeigt die Gegenecke nach +X/+Y“
  beispiele: SkriptBeispiel[];
  ohneBeispiel?: string; // Grund, warum kein Beispiel als Skript laufen kann (eigener Test statt dessen)
}
export interface BefehlBeschreibung {
  rolle?: "baustein" | "werkzeug";
  id: string;
  name: string;
  gruppe: BefehlGruppe;
  beschreibung: string;
  suchbegriffe: string[];
  braucht: Braucht[];
  taste?: string; // Tastenbelegung in der App
  art: "ablauf" | "direkt" | "fehlt"; // fehlt = noch nicht gebaut (nicht_gebaut)
  fern: boolean; // false → befehl.ausfuehren antwortet verboten (stattdessen)
  stattdessen?: string;
  skript?: SkriptHilfe; // ohne skript:false in den Params
}

export interface Meldung {
  nr: number; // fortlaufend je Sitzung
  zeit: string; // ISO
  art: "info" | "warnung" | "fehler";
  quelle: "app" | "seite" | "kern" | "fern";
  text: string;
}

export interface KernBild {
  art: "nativ" | "wasm";
  version: string;
  handles: number;
}
export interface FensterBild {
  sichtbar: boolean;
  fokus: boolean;
  breite: number;
  hoehe: number;
}

// hallo: grunddaten vom Transport (app … methoden) + halloDaten vom Kleber (oberflaeche … kennung)
// ── Verlauf, Stapel, Ereignisse ──
export interface VerlaufSchrittBild {
  index: number; // 0 = ältester Eintrag (Start)
  name: string;
  quelle?: FernQuelle;
  client?: string;
  zeit?: string; // ISO
  stand?: number; // Stand nach dem Schritt (fehlt bei Schritten aus einer Datei)
  objekte: string[]; // geändert ggü. dem Eintrag davor (≤ 5)
  teile?: number; // zusammengefasster Stapel: Anzahl Teilschritte
  nurAuswahl?: true;
}
export interface VerlaufListeBild {
  schritte: VerlaufSchrittBild[]; // neueste zuerst (auch Redo-Einträge über aktuell)
  aktuell: number;
  anzahl: number;
  kannZurueck: boolean;
  kannVor: boolean;
  stand: number;
  mehr?: true;
  weiter?: { ab: number };
}
export interface StapelErgebnis {
  ok: true;
  name: string; // Verlaufsschritt
  schritte: number;
  probelauf?: true; // pruefen: gerechnet und zurückgesetzt
  zusammengefasst: boolean; // ein Verlaufsschritt (sonst einzeln, z. B. weil der Nutzer dazwischen arbeitete)
  neu: string[];
  geaendert: string[];
  entfernt: string[];
  objekte: ObjektBild[];
  aliase: Record<string, string>;
  pruefungen: { index: number; ok: boolean }[];
  warnungen: string[];
  stand: number;
}
// Zustand des Live-Modus (live.lesen, auch in status). aktiv: sichtbares Fenster mit Zeiger und Leiste – false in der
// unsichtbaren Instanz und ohne Oberfläche
export interface LiveBild {
  aktiv: boolean;
  tempo: LiveTempo;
  zeiger: boolean;
  kameraFolgen: boolean;
  pausiert: boolean;
  grund?: "nutzer" | "auto";
  gestoppt: boolean;
  auftrag?: string;
  fertig?: boolean;
  schritte: number;
  uebergabe?: { name: string; pfad: string };
  nutzerGewaehlt?: string[]; // Einstellungen, die der Nutzer selbst in der Leiste gewählt hat (Claude ändert sie nicht)
}
export const EREIGNIS_ARTEN = ["stand", "befehl", "meldung", "live", "projekt"] as const;
export type EreignisArt = (typeof EREIGNIS_ARTEN)[number];
export interface EreignisBild {
  nr: number;
  art: EreignisArt;
  zeit: string; // ISO
  wer: "nutzer" | "fern" | "app";
  client?: string;
  text?: string;
  stand?: number;
}
// szene.lesen mit seit: was sich seit diesem Stand geändert hat (voll: ObjektBild, kurz: ObjektKurz). Ist seit zu alt
// (nicht mehr im Ringpuffer), kommt die normale Antwort mit voll: true.
export interface SzeneDeltaBild {
  stand: number;
  seit: number;
  neu: ObjektBild[];
  geaendert: ObjektBild[];
  entfernt: string[];
  schritte: { stand: number; name: string; quelle: FernQuelle; client?: string }[];
}

export interface Hallo {
  app: "formwerk";
  version: string;
  protokoll: number; // kompatibel, solange = FERN_PROTOKOLL
  pid: number;
  methoden: string[]; // was diese Instanz kann
  faehigkeiten?: string[]; // ab v2: neue optionale Params an bestehenden Methoden („methode.param“); fehlt bei v1
  oberflaeche: 2 | null; // null: keine Oberfläche 2.0 verbunden (v0.1, Fenster zu, lädt noch)
  bereit: boolean; // Oberfläche 2.0 verbunden und Kern bereit
  testmodus: boolean;
  unsichtbar: boolean; // eigene unsichtbare Fern-Instanz
  kennung: string | null; // FORMWERK_FERN_KENNUNG beim Start
}
export interface Status extends Hallo {
  clients: { id: number; name: string }[]; // Verbindungen (Transport)
  schlange: { wartend: number; laeuft: string | null }; // laeuft: Methode im Schlangenplatz
  fenster: FensterBild | null;
  kern: KernBild | null;
  projekt: ProjektBild | null; // null: keine Oberfläche
  befehl: BefehlLaufBild | null;
  stand: number | null;
  fernOffen: FernOffenBild | null;
  live?: LiveBild | null; // Live-Modus (null: keine Oberfläche)
}
// Ein mit offenLassen geöffneter Fernbefehl, der auf befehl.antworten wartet
export interface FernOffenBild {
  befehl: string;
  client: string;
  restMs: number; // bis zum Abbruch (frist)
}

export interface BildErgebnis {
  mime: "image/png";
  breite: number;
  hoehe: number;
  bytes: number;
  png?: string; // Base64 – ohne pfad immer, mit pfad nur bei daten:true
  pfad?: string; // geschrieben (echter, absoluter Pfad)
  kamera: KameraBild | null; // Kamera des Bildes (raster: die sichtbare); null bei quelle "fenster"
  // Additiv: je Kachel Ansicht, Projektion, Kamera und Maßstab; Stand der Szene im Bild; Hinweise (z. B. Lineal nur
  // ortho)
  kacheln?: KachelBild[];
  stand?: number;
  warnungen?: string[];
}

// erzeuger.setzen: neu gerechnet, ein Verlaufsschritt. geaendert = das Objekt und seine Satz-Partner (Deckel …).
export interface ErzeugerSetzenBild {
  daten?: Record<string, unknown>;
  id: string;
  geaendert: string[];
  objekte: ObjektBild[]; // die geänderten Objekte danach
  info: InfoZeileBild[]; // Info-Zeilen des Erzeugers (Maße, Herkunft der Profilwerte, Warnungen)
  hinweise: string[]; // z. B. „Flächenfarben auf alten Flächen entfernt“
  stand: number;
}

// ── Params je Methode ────────────────────────────────────────────────────────────────────────────────────
// Keine .default(): Eingabe = Ausgabe; Vorgaben stehen in VORGABEN und in den Beschreibungen.

const Leer = z.strictObject({});
const Verwerfen = z.boolean().optional().describe("Ungespeicherte Änderungen verwerfen – nur auf ausdrücklichen Wunsch");
const Ueberschreiben = z.boolean().optional().describe("Vorhandene Datei überschreiben – nur auf ausdrücklichen Wunsch");
const Schritte = z.number().int().min(1).max(PARAM_GRENZEN.rueckgaengigMax).optional().describe("Anzahl Schritte, Standard 1");
const befehlsZeitlimit = (m: "befehl.ausfuehren" | "befehl.antworten") =>
  z
    .number()
    .int()
    .min(1000)
    .max(METHODEN[m].maxZeitlimitMs - ZEITLIMIT_PUFFER_MS)
    .optional()
    .describe(`Frist dieses Aufrufs in ms (Standard ${METHODEN[m].zeitlimitMs}); überschritten → Befehl abgebrochen, nichts geändert`);
const OffenLassen = z.boolean().optional().describe("Fehlen Antworten oder passt eine nicht, bleibt der Befehl offen (status wartet) – weiter mit befehl.antworten");
const FristMs = z.number().int().min(1000).max(PARAM_GRENZEN.offenFristMaxMs).optional().describe(`Nur mit offenLassen: so lange wartet der offene Befehl auf befehl.antworten (Standard ${VORGABEN.offenFristMs} ms)`);
const fristNurOffen = (p: { offenLassen?: boolean; fristMs?: number }, ctx: z.RefinementCtx) => {
  if (p.fristMs !== undefined && p.offenLassen !== true) ctx.addIssue({ code: "custom", message: "fristMs gilt nur mit offenLassen: true", path: ["fristMs"] });
};
// Erzeuger-Parameter wie im Projekt (schema.ts ParamWert): Zahl, Text (Listen als JSON-Text), Schalter, Punkt
const ParamName = z.string().min(1).max(64);
export const ParamWert = z.union([zahl, z.string().max(PARAM_GRENZEN.paramWertMax), z.boolean(), Vec3]);
// Form der Antwort: kurz = Objekte mit Hülle und Volumen, voll = alle Felder, ids = nur Ids
export const AUSGABEN = ["kurz", "voll", "ids"] as const;
export type Ausgabe = (typeof AUSGABEN)[number];
const AusgabeParam = z.enum(AUSGABEN).optional().describe("kurz (Objekte mit Hülle und Volumen) · voll (alle Felder) · ids – CLI/MCP: Standard kurz");
const Detail = z.enum(["kurz", "voll"]).optional().describe("kurz oder voll – CLI/MCP: Standard kurz");
const Ab = z.number().int().min(0).optional().describe("Seite ab diesem Eintrag (aus weiter.ab der vorigen Antwort)");
const Seite = z.strictObject({
  max: z.number().int().min(1).max(PARAM_GRENZEN.seiteMax).optional().describe(`Höchstens so viele (Standard ${VORGABEN.seiteMax})`),
  ab: Ab,
  filter: TeilFilter.optional(),
});
export const SeitenWahl = z.union([z.boolean(), Seite]);

// ── Bausteine für Objekt ändern, Stapel und Verlauf ──
// Platzierung: 16 Zahlen spaltenweise (three.js), affin (letzte Zeile 0 0 0 1), nicht entartet
const Platzierung = z
  .array(zahl)
  .length(16)
  .refine((m) => m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1, "affin: letzte Zeile 0 0 0 1 (m[3], m[7], m[11] = 0, m[15] = 1)")
  .refine((m) => Math.abs(m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) - m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) + m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!)) > 1e-12, "entartet (Determinante 0)")
  .describe("16 Zahlen spaltenweise wie three.js, absolut (Welt)");
const Ausrichtung = z.enum(["min", "mitte", "max"]);
const Farbe = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Farbe als #rrggbb");
// Alias im Stapel (und im MCP sitzungsweit): „$platte“; „$geh.deckel“ (Satzteil) bzw. „$geh.2“ (weiteres neues Objekt)
export const ALIAS_MUSTER = /^\$[A-Za-z_][A-Za-z0-9_-]*$/;
// Gelesen auch mit Satzteil bzw. Nummer: „$geh.deckel“, „$geh.2“
export const ALIAS_BEZUG = /^\$[A-Za-z_][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)?$/;
const AliasName = z.string().max(64).regex(ALIAS_MUSTER, "Alias wie „$platte“ (Buchstabe nach $, dann Buchstaben, Ziffern, _ oder -)");
export const AusrichtenAuftrag = z
  .strictObject({ x: Ausrichtung.optional(), y: Ausrichtung.optional(), z: Ausrichtung.optional(), an: z.union([z.literal("ursprung"), ObjRef]).optional().describe("ursprung (Standard) oder ein Objekt") })
  .refine((a) => a.x !== undefined || a.y !== undefined || a.z !== undefined, "x, y oder z angeben");
export const MerkmalAuftrag = z
  .strictObject({
    id: z.string().min(1).max(256).describe("Merkmal-Id (objekt.info, Erzeuger-Merkmale)"),
    entfernen: z.literal(true).optional(),
    ort: z.strictObject({ art: z.literal("flaeche"), tag: Tag.optional(), filter: TeilFilter.optional(), punkt: Vec3.describe("Neuer Ort (Welt) auf der Fläche") }).optional().describe("Merkmal mit einem Ort an diesen Punkt der Fläche setzen"),
  })
  .refine((m) => (m.entfernen === true) !== (m.ort !== undefined), "entfernen oder ort – genau eins");
const ObjektAendernFelder = {
  ids: ObjRefs.min(1).describe("Objekte (Id, Name oder $alias)"),
  name: z.string().min(1).max(200).optional().describe("Neuer Name – nur bei einer Id"),
  sichtbar: z.boolean().optional(),
  gesperrt: z.boolean().optional().describe("Gesperrte Objekte ändert der Aufruf nur mit gesperrt: false"),
  farbe: z.union([Farbe, z.null()]).optional().describe("#rrggbb, null = keine eigene Farbe"),
  imExport: z.boolean().optional().describe("Im Export (bisher druckbar) – Körper und Netzkörper"),
  gruppe: z.union([z.string().min(1).max(200), z.null()]).optional().describe("Gruppen-Id oder -Name; ein neuer Name legt sie an; null = aus der Gruppe"),
  platzierung: Platzierung.optional().describe("Absolute Platzierung (Körper, Netzkörper); skaliert sperrt den Erzeuger"),
  ausrichten: AusrichtenAuftrag.optional().describe("Jedes Objekt einzeln: Hülle an min/mitte/max des Ursprungs (0) bzw. der Hülle von an – z: min legt es auf die Grundebene"),
  merkmal: MerkmalAuftrag.optional(),
  // 1.1 (FAEHIGKEITEN „objekt.aendern.darstellung“): Hüllkörper zeigen – nur Anzeige, die Form bleibt
  darstellung: z.union([z.enum(["quader", "konvex"]), z.null()]).optional().describe("Körper/Netzkörper als Hüllquader oder konvexe Hülle zeigen; null = normal (nur Anzeige)"),
  // 1.4 (FAEHIGKEITEN „objekt.aendern.werkstoff“): Werkstoff für Masse & Stückliste
  werkstoff: z.union([z.string().min(1).max(120), z.null()]).optional().describe("Werkstoff-Id (z. B. alu, stahl, edelstahl, pla, petg) oder null zum Entfernen"),
};
const objektAendernPruefen = (p: { ids: string[]; name?: string; merkmal?: unknown; [k: string]: unknown }, ctx: z.RefinementCtx) => {
  if (p.name !== undefined && p.ids.length !== 1) ctx.addIssue({ code: "custom", message: "name nur bei genau einer Id", path: ["name"] });
  if (p.merkmal !== undefined && p.ids.length !== 1) ctx.addIssue({ code: "custom", message: "merkmal nur bei genau einer Id", path: ["merkmal"] });
  if (p.platzierung !== undefined && p.ausrichten !== undefined) ctx.addIssue({ code: "custom", message: "platzierung oder ausrichten, nicht beides", path: ["ausrichten"] });
  const aenderungen = ["name", "sichtbar", "gesperrt", "farbe", "imExport", "gruppe", "platzierung", "ausrichten", "merkmal", "darstellung", "werkstoff"];
  if (!aenderungen.some((k) => p[k] !== undefined)) ctx.addIssue({ code: "custom", message: `nichts zu ändern – ${aenderungen.join(", ")}`, path: [] });
};
export const ObjektAendern = z.strictObject(ObjektAendernFelder).superRefine(objektAendernPruefen);

// Schritte eines Stapels – je Art ein Schlüssel. Bezüge nehmen Ids, Namen und Aliase früherer Schritte.
const Notiz = z.string().max(500).optional().describe("Kurze Erklärung für den Nutzer (Live)");
const StapelBefehl = z.strictObject({
  befehl: z.string().min(1).max(64).describe("Befehls-Id wie formwerk_befehl"),
  parameter: z.record(z.string(), z.unknown()).optional(),
  antworten: Antworten.optional(),
  auswahl: AuswahlVorgabe.optional(),
  name: z.string().min(1).max(200).optional().describe("Name des Teilschritts"),
  als: AliasName.optional().describe("Alias fürs erste neue Objekt (sonst das geänderte)"),
  rezept: z.enum(["uebernehmen", "loesen"]).optional(),
  notiz: Notiz,
});
const StapelObjekt = z.strictObject({ objekt: ObjektAendern, notiz: Notiz });
const StapelErzeuger = z.strictObject({
  erzeuger: z.strictObject({
    ablage: z.union([z.enum(["frei", "mitte"]), Vec3]).optional(),
    art: z.string().min(1).max(120).describe("Erzeuger-Art, z. B. „gehaeuse“ oder „kistenbau--kiste“ (Plugin)"),
    parameter: z.record(ParamName, ParamWert).optional().describe("Abweichungen von den Vorgaben – Namen wie in objekt_info {parameter}"),
    name: z.string().min(1).max(200).optional(),
    als: AliasName.optional(),
  }),
  notiz: Notiz,
});
const StapelSetzen = z.strictObject({ setzen: z.strictObject({ id: ObjRef, parameter: z.record(ParamName, ParamWert).refine((p) => Object.keys(p).length >= 1, "mindestens ein Parameter") }), notiz: Notiz });
export const PruefeAuftrag = z
  .strictObject({
    objekt: ObjRef.optional().describe("Ohne: was der vorige Schritt neu angelegt bzw. geändert hat"),
    min: Vec3.optional().describe("Hülle min (Welt), ± toleranz"),
    max: Vec3.optional(),
    volumen: z.number().min(0).optional().describe("mm³, Summe der Körper, relativ ± 1e-4"),
    gueltig: z.literal(true).optional(),
    toleranz: z.number().positive().max(10).optional().describe("mm für min/max, Standard 0,01"),
    // eine Messung mit Soll – abstand (kürzester), mitte (Mitte–Mitte), winkel, wand, durchmesser
    messen: MessAuftrag.optional(),
    abstand: z.number().min(0).optional().describe("Soll für messen: kürzester Abstand in mm"),
    mitte: z.number().min(0).optional().describe("Soll für messen: Mitte–Mitte in mm"),
    winkel: z.number().min(0).max(180).optional().describe("Soll für messen: Winkel in Grad (Toleranz 0,01°)"),
    wand: z.number().min(0).optional().describe("Soll für messen mit art wand: Wandstärke in mm"),
    durchmesser: z.number().positive().optional().describe("Soll für messen: Ø von a in mm"),
  })
  .refine((p) => p.min !== undefined || p.max !== undefined || p.volumen !== undefined || p.gueltig !== undefined || p.messen !== undefined, "min, max, volumen, gueltig oder messen angeben")
  .refine((p) => p.messen === undefined || [p.abstand, p.mitte, p.winkel, p.wand, p.durchmesser].some((x) => x !== undefined), { error: "messen braucht ein Soll: abstand, mitte, winkel, wand oder durchmesser", path: ["messen"] })
  .refine((p) => p.messen !== undefined || [p.abstand, p.mitte, p.winkel, p.wand, p.durchmesser].every((x) => x === undefined), { error: "abstand, mitte, winkel, wand und durchmesser gelten nur mit messen", path: ["messen"] });
const StapelPruefe = z.strictObject({ pruefe: PruefeAuftrag, notiz: Notiz });
export const StapelSchritt = z.union([StapelBefehl, StapelObjekt, StapelErzeuger, StapelSetzen, StapelPruefe], {
  error: "Schritt: {befehl, antworten?, auswahl?, als?} · {objekt: {ids, …}} · {erzeuger: {art, parameter?, als?}} · {setzen: {id, parameter}} · {pruefe: {objekt?, min?, max?, volumen?, gueltig?}}",
});
export type StapelSchritt = z.infer<typeof StapelSchritt>;
// ── Rezepte ──
const RezeptName = z.string().min(1).max(80);
const RezeptParameterWert = z.union([zahl, z.string().max(200), z.looseObject({ wert: zahl, min: zahl.optional(), max: zahl.optional(), einheit: z.enum(["mm", "°", "×", ""]).optional(), schritt: zahl.positive().optional(), text: z.string().max(120).optional() })]);
const RezeptParameterListe = z
  .union([z.record(z.string().min(1).max(40), RezeptParameterWert), z.array(z.looseObject({ name: z.string().min(1).max(40), wert: zahl }))])
  .describe("Parameter des Rezepts: {name: Zahl | {wert, min?, max?, einheit?, schritt?, text?}} – Namen a–z, A–Z, 0–9, _ (Buchstabe zuerst)");
const RezeptSchritte = z.array(z.record(z.string(), z.unknown())).min(1).max(PARAM_GRENZEN.stapelSchritte).describe("Schritte wie formwerk_stapel; Zahlen und Texte dürfen \"${ausdruck}\" sein (+ − * / ( ), min max abs round sqrt, pi)");
const RezeptErgebnis = z.array(z.string().max(64).regex(ALIAS_BEZUG, "Alias wie „$platte“ oder „$figur.kopf“")).min(1).max(64).describe("Aliase der Ergebnisobjekte, z. B. [\"$halter\"] (höchstens 64; bei Erzeugern mit mehreren Teilen mit Rolle, z. B. \"$figur.kopf\")");

const WarteBisFrei = z.number().min(0).max(PARAM_GRENZEN.warteBisFreiS).optional().describe("Sekunden auf den laufenden Befehl des Nutzers warten, dann erst belegt (Standard 0)");

// szene.lesen ohne Prüfregel (der MCP nimmt detail heraus und hängt die Regel selbst an)
export const SzeneLesen = z.strictObject({
  ids: ObjRefs.optional().describe("Nur diese Objekte/Regionen (Id oder Name; unbekannte → nicht_gefunden)"),
  arten: z.array(z.enum(OBJEKT_ARTEN)).max(OBJEKT_ARTEN.length).optional().describe("Nur Objekte dieser Arten"),
  detail: Detail,
  max: z.number().int().min(1).max(PARAM_GRENZEN.seiteMax).optional().describe("Höchstens so viele Objekte (kurz ohne max: bis ≈ 2 KB)"),
  ab: Ab,
  // Fähigkeiten szene.lesen.seit/.name
  seit: z.number().int().min(0).optional().describe("Nur was sich seit diesem Stand geändert hat (neu, geaendert, entfernt, schritte)"),
  name: z.string().min(1).max(200).optional().describe("Namensmuster, * = beliebig, ohne Groß/klein, z. B. „Deckel*“"),
});
export const seitAllein = (p: { seit?: number; ids?: unknown; arten?: unknown; name?: unknown; max?: unknown; ab?: unknown }, ctx: z.RefinementCtx) => {
  if (p.seit !== undefined) for (const k of ["ids", "arten", "name", "max", "ab"] as const) if (p[k] !== undefined) ctx.addIssue({ code: "custom", message: `${k} gilt nicht mit seit (die Änderungen kommen ganz)`, path: [k] });
};

// ── Bausteine zum Lesen: Abfragen passend zur Art, Prüfbild, Log ──

// Welche Filter-Angaben zu Flächen bzw. Kanten passen (auch in nicht/oder, angrenzend als Bezug der anderen Art)
const NUR_FLAECHEN = ["normale", "rolle", "flaeche"] as const;
const NUR_KANTEN = ["richtung", "kante", "laenge"] as const;
// Skizzenelemente kennen nur Lage, Länge, Radius und Richtung – nichts aus Flächen und Topologie
const NICHT_ELEMENTE = ["normale", "rolle", "kante", "angrenzend", "loch", "flaeche", "achse"] as const;
const NUR_ELEMENTE = ["regel"] as const;
// `regelTyp`: ein übergeordneter Filter hat schon typ „bedingung“/„mass“ (dann gilt regel auch in nicht/oder)
export function filterPassend(art: "flaeche" | "kante" | "element", f: TeilFilter, ctx: z.RefinementCtx, pfad: (string | number)[], regelTyp = false): void {
  if (art === "element") {
    if (f.typ !== undefined && !(ELEMENT_TYPEN as readonly string[]).includes(f.typ)) ctx.addIssue({ code: "custom", message: `Typ „${f.typ}“ gibt es nicht für Skizzenelemente (${ELEMENT_TYPEN.join(", ")})`, path: [...pfad, "typ"] });
    for (const k of NICHT_ELEMENTE) if (f[k] !== undefined) ctx.addIssue({ code: "custom", message: `${k} gilt nicht für Skizzenelemente – typ, regel, z, in, extrem, naechsteZu, radius, laenge, richtung (mit winkelToleranz), nicht, oder, sortieren`, path: [...pfad, k] });
    const mitTyp = regelTyp || f.typ === "bedingung" || f.typ === "mass";
    if (f.regel !== undefined && !mitTyp) ctx.addIssue({ code: "custom", message: "regel braucht typ „bedingung“ oder „mass“ (im selben oder einem übergeordneten Filter)", path: [...pfad, "regel"] });
    if (f.nicht) filterPassend(art, f.nicht, ctx, [...pfad, "nicht"], mitTyp);
    f.oder?.forEach((g, i) => filterPassend(art, g, ctx, [...pfad, "oder", i], mitTyp));
    return;
  }
  const wo = art === "flaeche" ? "Flächen" : "Kanten";
  const typen: readonly string[] = art === "flaeche" ? FLAECHEN_TYPEN : KANTEN_TYPEN;
  for (const k of NUR_ELEMENTE) if (f[k] !== undefined) ctx.addIssue({ code: "custom", message: `${k} gilt nur für Skizzen (art „element“, typ bedingung/mass)`, path: [...pfad, k] });
  if (f.typ !== undefined && !typen.includes(f.typ)) ctx.addIssue({ code: "custom", message: `Typ „${f.typ}“ gibt es nicht für ${wo}`, path: [...pfad, "typ"] });
  for (const k of art === "flaeche" ? NUR_KANTEN : NUR_FLAECHEN) {
    if (f[k] !== undefined) ctx.addIssue({ code: "custom", message: `${k} gilt nur für ${art === "flaeche" ? "Kanten" : "Flächen"}${k === "rolle" ? " – Kanten an einer Rolle: angrenzend: {rolle}" : ""}`, path: [...pfad, k] });
  }
  if (f.nicht) filterPassend(art, f.nicht, ctx, [...pfad, "nicht"]);
  f.oder?.forEach((g, i) => filterPassend(art, g, ctx, [...pfad, "oder", i]));
  const a = f.angrenzend;
  if (a && "art" in a && a.art === "kante" && art === "kante") ctx.addIssue({ code: "custom", message: "Kanten an einer Kante gibt es nicht – angrenzend nimmt bei Kanten eine Fläche oder Rolle", path: [...pfad, "angrenzend"] });
  if (a && "filter" in a) filterPassend(a.art, a.filter, ctx, [...pfad, "angrenzend", "filter"]);
}
// Neue Angaben des TeilFilters – nur an Apps mit der Fähigkeit „teile.suchen.topologie“ (abgleich.ts)
export const FILTER_NEU: readonly string[] = Object.freeze(["rolle", "kante", "angrenzend", "loch", "laenge", "flaeche", "achse", "naechsteZu", "nicht", "oder", "sortieren"]);

export const PRUEFBILD_FELDER = {
  projektion: z.enum(["ortho", "perspektive"]).optional().describe("Standard ortho (bei ansicht „aktuell“ perspektive)"),
  kacheln: z.array(Kachel).min(1).max(4).optional().describe(`1–4 Ansichten in einem Bild (statt ansicht), je mit Kamera, Schnitt, Gelenk – Standard ${VORGABEN.kachelBreite}×${VORGABEN.kachelHoehe}`),
  nur: ObjRefs.min(1).optional().describe("Nur diese Objekte zeigen (isolieren)"),
  ausblenden: ObjRefs.min(1).optional().describe("Diese Objekte im Bild weglassen"),
  durchsichtig: ObjRefs.min(1).optional().describe("Diese Objekte durchscheinend zeigen"),
  hervorheben: Hervorheben.optional().describe("Teile bzw. Objekte in der Agentenfarbe zeigen – die Auswahl bleibt"),
  auswahlZeigen: z.boolean().optional().describe("Auswahl des Nutzers getönt zeigen (Standard false)"),
  schnitt: Schnitt.optional().describe("Schnitt: {achse, wert, behalten?} oder {ebene} – Schnittflächen gefüllt"),
  masse: z.boolean().optional().describe("Hüllmaße je Objekt einzeichnen"),
  lineal: z.boolean().optional().describe("cm-Lineal oben und links (nur ortho)"),
  gitter: z.boolean().optional().describe("1-cm-Gitter über dem Bild (nur ortho)"),
  beschriftung: z.boolean().optional().describe("Objektnamen einzeichnen"),
  gelenk: Gelenk.optional().describe("Scharnier fürs Bild um winkel drehen (die Szene bleibt)"),
};
export const PRUEFBILD_SCHLUESSEL = Object.keys(PRUEFBILD_FELDER) as (keyof typeof PRUEFBILD_FELDER)[];
function pruefbildPruefen(p: { ansicht?: string; kacheln?: unknown[]; projektion?: string }, ctx: z.RefinementCtx) {
  if (p.kacheln !== undefined && p.ansicht !== undefined) ctx.addIssue({ code: "custom", message: "kacheln oder ansicht, nicht beides", path: ["kacheln"] });
}
const LogFilter = z.enum(["fehler", "fern", "kern"]).describe("fehler · fern (Fernsteuerung) · kern");

// objekt.info ohne Prüfregel (der MCP nimmt detail heraus und hängt die Regel selbst an)
export const ObjektInfoLesen = z.strictObject({
  id: ObjRef.optional().describe("Objekt-Id oder eindeutiger Name"),
  // Fähigkeit objekt.info.ids: mehrere auf einmal → {objekte: [...]}
  ids: ObjRefs.min(1).max(PARAM_GRENZEN.infoIds).optional().describe(`Bis zu ${PARAM_GRENZEN.infoIds} Objekte auf einmal (statt id)`),
  koordinaten: z.enum(["welt", "lokal"]).optional().describe("Standard welt"),
  detail: Detail,
  flaechen: SeitenWahl.optional().describe(`Flächen mit Tag, Typ, Mitte, Normale, Radius – seitenweise ({max, ab, filter}, Standard ${VORGABEN.seiteMax})`),
  kanten: SeitenWahl.optional().describe("Kanten mit Tag, Typ, Endpunkten, Länge, Kreis, Nachbarflächen und Knick – seitenweise wie flaechen"),
  // Fähigkeit objekt.info.fangpunkte: {art, max} wählt aus
  fangpunkte: z
    .union([z.boolean(), z.strictObject({ art: z.array(z.enum(["ecke", "kantenmitte", "zentrum"])).min(1).max(3).optional(), max: z.number().int().min(1).max(PARAM_GRENZEN.seiteMax).optional() })])
    .optional()
    .describe("Fangpunkte (Ecke, Mitte, Zentrum) – voll immer, kurz nur damit; {art, max} wählt aus"),
  parameter: z.boolean().optional().describe("Parameter des Erzeugers (kurz; interne fehlen)"),
  schema: z.boolean().optional().describe("JSON-Schema der Erzeuger-Parameter (Typ, Bereich, Bedeutung; interne fehlen)"),
});
export const idOderIds = (p: { id?: string; ids?: string[] }, ctx: z.RefinementCtx) => {
  if ((p.id === undefined) === (p.ids === undefined)) ctx.addIssue({ code: "custom", message: "id oder ids – genau eins", path: ["id"] });
};

// 1.1 kollisionen.pruefen (ohne superRefine, damit der MCP `detail` weglassen kann)
export const KollisionenParams = z.strictObject({
  a: ObjRefs.min(1).optional().describe("Liste A (Id/Name); fehlt: alle gegen alle; ein Teil allein: gegen den Rest"),
  b: z.union([ObjRefs.min(1), z.literal("rest")]).optional().describe("Liste B; „rest“ = alle übrigen; fehlt: A untereinander"),
  mindestabstand: z.number().min(0).max(1000).optional().describe("mm, näher = zu nah (Standard 0)"),
  toleranz: z.number().min(0).max(100).optional().describe("Berührtoleranz mm (Standard 0,01)"),
  exakt: z.boolean().optional().describe("Paare im Kern bestätigen (Standard true)"),
  gruppenAuslassen: z.boolean().optional().describe("Teile einer Gruppe nicht gegeneinander"),
  gesperrteAuslassen: z.boolean().optional().describe("Zwei gesperrte nicht gegeneinander (Standard true)"),
  ausgeblendete: z.boolean().optional().describe("Ausgeblendete mitprüfen"),
  max: z.number().int().min(1).max(PARAM_GRENZEN.ids).optional().describe("Höchstens so viele Befunde (Standard 50, MCP 20)"),
  ab: z.number().int().min(0).optional().describe("Befunde ab dieser Nummer (weiter.ab)"),
  text: z.boolean().optional().describe("Bericht als Text dazu (dieselben Befunde)"),
  detail: z.enum(["kurz", "voll"]).optional().describe("kurz: gerundet wie alle Kurzformen"),
});
export function kollisionsRegeln(p: { a?: unknown; b?: unknown }, ctx: z.RefinementCtx): void {
  if (p.b !== undefined && p.a === undefined) ctx.addIssue({ code: "custom", message: "b gilt nur mit a", path: ["b"] });
}

export const PARAMS = {
  // Client meldet sich an; Antwort sagt, was die Instanz kann. Mehrfach erlaubt (ändert nur Name/cwd).
  "hallo": z.strictObject({
    client: z.string().min(1).max(100).refine((t) => !STEUERZEICHEN.test(t), "client ohne Steuerzeichen").optional().describe("Name des Clients, z. B. „formwerk-mcp/claude-code“"),
    version: z.string().max(50).optional(),
    protokoll: z.number().int().optional().describe("FERN_PROTOKOLL des Clients"),
    cwd: z.string().min(1).max(4096).refine((p) => istAbsolut(p) && !STEUERZEICHEN.test(p), "cwd muss ein absoluter Pfad sein").optional().describe("Arbeitsordner für relative Pfade"),
  }),
  "status": Leer,
  // Ungespeichertes nur mit verwerfen (sonst ungespeichert); die Antwort geht vor dem Beenden hinaus
  "app.beenden": z.strictObject({ verwerfen: Verwerfen }),
  "fenster.setzen": z
    .strictObject({
      vorne: z.boolean().optional().describe("Fenster zeigen und nach vorne holen"),
      breite: z.number().int().min(400).max(8192).optional().describe("Innenbreite in Pixeln"),
      hoehe: z.number().int().min(300).max(8192).optional().describe("Innenhöhe in Pixeln"),
    })
    .refine((p) => p.vorne !== undefined || p.breite !== undefined || p.hoehe !== undefined, "vorne, breite oder hoehe angeben"),

  // Kurz: Objekte mit Hülle und Volumen, Seiten nach max/ab bzw. ohne max nach VORGABEN.szeneBudget
  "szene.lesen": SzeneLesen.superRefine(seitAllein),
  "objekt.info": ObjektInfoLesen.superRefine(idOderIds),
  // Lesend (v2). Ohne objekt: alle sichtbaren Körper (Treffer mit objekt). teile = fertige Bezüge für auswahl.
  "teile.suchen": z
    .strictObject({
      objekt: ObjRef.optional().describe("Objekt-Id oder Name; ohne: alle sichtbaren Körper"),
      art: z.enum(["flaeche", "kante", "element"]).describe("flaeche · kante · element (Punkte und Elemente von Skizzen)"),
      filter: TeilFilter.optional(),
      max: z.number().int().min(1).max(PARAM_GRENZEN.teileMax).optional().describe(`Höchstens so viele Treffer (Standard ${VORGABEN.teileMax})`),
      ab: Ab,
      detail: z.enum(["tags", "kurz", "voll"]).optional().describe("tags: nur Tags je Objekt · kurz · voll (mit Endpunkten) – CLI/MCP: Standard kurz"),
    })
    .superRefine((p, ctx) => {
      if (p.filter) filterPassend(p.art, p.filter, ctx, ["filter"]);
    }),
  "auswahl.setzen": z
    .strictObject({
      objekte: z.union([ObjRefs, z.literal("alle")]).optional().describe("Objekte (Id oder Name) bzw. Regions-Ids – oder „alle“ (sichtbare)"),
      arten: z.array(z.enum(OBJEKT_ARTEN)).max(OBJEKT_ARTEN.length).optional().describe("Nur mit objekte „alle“: nur diese Arten"),
      teile: z.array(TeilBezug).max(PARAM_GRENZEN.ids).optional().describe("Flächen/Kanten: {objekt, art, tag} · {objekt, art, tags} · {objekt?, art, filter, anzahl?}"),
      modus: z.enum(["ersetzen", "hinzu", "weg", "leeren"]).optional().describe("Standard ersetzen"),
      erwarteterStand: Stand.optional(),
    })
    .superRefine((p, ctx) => {
      const etwas = !!(p.objekte === "alle" || p.objekte?.length || p.teile?.length);
      if (p.modus === "leeren" && etwas) ctx.addIssue({ code: "custom", message: "leeren nimmt keine objekte/teile", path: ["modus"] });
      if ((p.modus === "hinzu" || p.modus === "weg") && !etwas) ctx.addIssue({ code: "custom", message: `${p.modus} braucht objekte oder teile`, path: ["modus"] });
      if (p.arten && p.objekte !== "alle") ctx.addIssue({ code: "custom", message: "arten gilt nur mit objekte: \"alle\"", path: ["arten"] });
    }),

  "befehle.liste": z.strictObject({
    suche: z.string().max(200).optional().describe("Suchtext (deutsch oder englisch, z. B. „fillet“)"),
    gruppe: z.enum(BEFEHL_GRUPPEN).optional(),
    ids: z.array(z.string().min(1).max(64)).max(PARAM_GRENZEN.ids).optional().describe("Nur diese Befehls-Ids"),
    nurFern: z.boolean().optional().describe("Nur Befehle, die per Fern laufen"),
    skript: z.boolean().optional().describe("Skript-Hilfe (Ablauf, Beispiele) mitliefern, Standard true (nur detail voll)"),
    passend: z.boolean().optional(),
    detail: z.enum(["ids", "liste", "hilfe", "schema", "voll"]).optional().describe("ids: nur Ids je Gruppe · liste: Id, Name, Zweck · hilfe: Ablauf und Beispiel ohne Tastenwissen · voll"),
    max: z.number().int().min(1).max(PARAM_GRENZEN.ids).optional().describe("Höchstens so viele (liste/hilfe)"),
  }),
  // Startet einen Befehl und beantwortet seine Fragen der Reihe nach. Regeln:
  // - befehl_unbekannt (mit den drei nächsten Ids, „heißt jetzt“ bzw. „entfällt“) · nicht_gebaut · verboten
  //   {stattdessen} (Befehl öffnet Dialoge)
  // - Läuft ein Nutzerbefehl → belegt {befehl}; mit laufendenAbbrechen wird er abgebrochen (nur auf Wunsch).
  //   Ist ein Fernbefehl offen (eigener oder fremder) → belegt; erst befehl.antworten oder befehl.abbrechen.
  // - auswahl wird vorher gesetzt (eigener Auswahl-Schritt); Namen und Abfragen werden dabei aufgelöst.
  // - Fehlen Antworten: ohne offenLassen Abbruch → antworten_fehlen {verbraucht, anforderung}; mit → wartet.
  // - Passt eine nicht (form) oder lehnt der Befehl sie ab (befehl): ohne offenLassen Abbruch →
  //   antwort_passt_nicht {index, grund, art, anforderung}; mit offenLassen → wartet, anforderung.abgelehnt,
  //   die restlichen Antworten dieses Aufrufs verworfen (warnungen).
  // - Überzählige Antworten: der Schritt bleibt, warnungen.
  // - Befehl wirft → befehl_fehler {text, kernCode?, index}. Esc/neuer Befehl des Nutzers → abgebrochen {durch}.
  // - zeitlimitMs überschritten → Abbruch, zeitlimit {ms, anforderung?, verbraucht}.
  // - Während ein Fernbefehl offen wartet, beantwortet die Oberfläche andere ändernde Aufrufe mit belegt
  //   (lesende laufen); er endet mit befehl.antworten, befehl.abbrechen, der Frist oder durch den Nutzer.
  "befehl.ausfuehren": z
    .strictObject({
      id: z.string().min(1).max(64).describe("Befehls-Id aus befehle.liste, z. B. „koerper.quader“"),
      parameter: z.record(z.string(), z.unknown()).optional(),
      name: z.string().min(1).max(200).optional(),
      als: z.string().regex(/^\$[a-zA-Z][a-zA-Z0-9_-]*$/).optional(),
      vorgaben: z.enum(["standard", "zuletzt"]).optional(),
      antworten: Antworten.optional().describe("Antworten der Reihe nach, je offener Frage eine"),
      auswahl: AuswahlVorgabe.optional().describe("Vorher auswählen (ersetzt die Auswahl)"),
      zeitlimitMs: befehlsZeitlimit("befehl.ausfuehren"),
      offenLassen: OffenLassen,
      fristMs: FristMs,
      laufendenAbbrechen: z.boolean().optional().describe("Einen laufenden Befehl des Nutzers abbrechen – nur auf ausdrücklichen Wunsch"),
      erwarteterStand: Stand.optional(),
      ausgabe: AusgabeParam,
      // Fähigkeiten befehl.ausfuehren.warteBisFrei/.pruefen
      warteBisFrei: WarteBisFrei,
      pruefen: z.boolean().optional().describe("Probelauf: rechnen, berichten, zurücksetzen – kein Verlaufsschritt"),
      notiz: Notiz, // Fähigkeit befehl.ausfuehren.notiz (Live-Modus)
      // Fähigkeit befehl.ausfuehren.rezept: ein Rezept-Teil direkt bearbeiten – uebernehmen hängt den Schritt ans Rezept, loesen macht es flach
      rezept: z.enum(["uebernehmen", "loesen"]).optional().describe("Bei einem Rezept-Teil, das der Befehl direkt ändert: uebernehmen = als Schritt ins Rezept · loesen = flach (Rezept bleibt)"),
    })
    .superRefine(fristNurOffen)
    .superRefine((p, ctx) => {
      if (p.pruefen === true && p.offenLassen === true) ctx.addIssue({ code: "custom", message: "pruefen geht nicht mit offenLassen", path: ["pruefen"] });
    }),
  // Weitere Antworten an den offenen Fernbefehl dieses Clients (Regeln wie oben). Keiner offen → nicht_gefunden
  // {was: "befehl"}; wurde er inzwischen abgebrochen (Nutzer, Frist), kommt einmalig abgebrochen {durch}.
  "befehl.antworten": z
    .strictObject({
      antworten: Antworten.min(1),
      zeitlimitMs: befehlsZeitlimit("befehl.antworten"),
      offenLassen: OffenLassen,
      fristMs: FristMs,
      ausgabe: AusgabeParam,
    })
    .superRefine(fristNurOffen),
  "befehl.anforderung": Leer,
  // Bricht nur einen Fernbefehl ab (quelle fern), nie einen des Nutzers
  "befehl.abbrechen": Leer,

  "verlauf.lesen": Leer,
  "verlauf.springen": z.strictObject({ index: z.number().int().min(0), epoche: z.number().int().min(0), erwarteterStand: Stand.optional() }),
  // bis (Fähigkeit): Stand eines Eintrags (verlauf.liste) oder eine Marke – so weit zurück bzw. vor
  "verlauf.rueckgaengig": z.strictObject({ schritte: Schritte, bis: z.union([z.number().int().min(0), z.string().min(1).max(64)]).optional().describe("Bis zu diesem Stand (verlauf.liste) bzw. dieser Marke"), erwarteterStand: Stand.optional() }).refine((p) => p.schritte === undefined || p.bis === undefined, { error: "schritte oder bis, nicht beides", path: ["bis"] }),
  "verlauf.wiederholen": z.strictObject({ schritte: Schritte, bis: z.union([z.number().int().min(0), z.string().min(1).max(64)]).optional().describe("Bis zu diesem Stand (verlauf.liste) bzw. dieser Marke"), erwarteterStand: Stand.optional() }).refine((p) => p.schritte === undefined || p.bis === undefined, { error: "schritte oder bis, nicht beides", path: ["bis"] }),

  "projekt.neu": z.strictObject({ verwerfen: Verwerfen }),
  "projekt.oeffnen": z.strictObject({ pfad: Pfad("projekt"), verwerfen: Verwerfen }),
  // Ohne pfad: unter dem bisherigen Projektpfad (ohne ueberschreiben erlaubt); gibt es keinen → pfad_unzulaessig
  "projekt.speichern": z.strictObject({ pfad: Pfad("projekt").optional(), ueberschreiben: Ueberschreiben }),
  // Ohne ids: die ausgewählten Körper, sonst alle sichtbaren im Export (koerper und netz). Format aus der Endung. Je
  // Exporteinheit ein Objekt (starre Einheiten zusammen).
  "export.datei": z
    .strictObject({
      pfad: Pfad("export"),
      format: z.enum(["3mf", "stl", "obj", "ply", "amf", "glb", "gltf", "step", "iges", "brep", "svg", "dxf", "pdf", "csv", "md"]).optional().describe("Muss zur Endung passen; ohne: aus der Endung"),
      einheit: z.enum(["mm", "cm", "m", "zoll"]).optional().describe("Zahlen in der Datei bei STL/OBJ/PLY/SVG/DXF (Vorgabe mm; 3MF/AMF/STEP mm, glTF m)"),
      ids: ObjRefs.min(1).optional().describe("Diese Objekte exportieren (Id oder Name)"),
      flach: z.boolean().optional().describe("true: jede Exporteinheit flach gelegt (z_min 0, nebeneinander ohne Überlappung); Standard: Lage wie in der Szene. STEP bleibt in Szenenlage"),
      ueberschreiben: Ueberschreiben,
      // Fähigkeiten export.datei.umfang/.jeObjekt (.feinheit kommt später)
      umfang: z.enum(["auswahl", "sichtbar", "alle"]).optional().describe("Ohne ids: auswahl, sichtbar (im Export) oder alle; Standard Auswahl, sonst sichtbar"),
      jeObjekt: z.boolean().optional().describe("Je Teil eine Datei neben pfad (<name>-<teil>.<endung>)"),
      feinheit: z.enum(["normal", "fein", "sehr fein"]).optional().describe("Vernetzung der Netzformate (Standard fein)"),
      // 1.4 (FAEHIGKEITEN „export.datei.zeichnung“): Optionen für technische 2D-Zeichnung (.pdf, oder .svg/.dxf mit zeichnung)
      zeichnung: z
        .strictObject({
          blatt: z.enum(["a4", "a3"]).optional(),
          ansicht: z.enum(["alle4", "vorne", "oben", "rechts", "iso"]).optional(),
          schnitt: z.enum(["x", "y", "z"]).nullable().optional(),
          schnittPos: z.number().finite().optional(),
          verdeckt: z.boolean().optional(),
          masse: z.boolean().optional(),
          vereinfachen: z.boolean().optional(),
          titel: z.string().max(200).optional(),
        })
        .optional()
        .describe("Optionen für technische 2D-Zeichnung (.pdf/.svg/.dxf mit Ansichten, Schnitt A–A & Schriftfeld)"),
    })
    .superRefine((p, ctx) => {
      const ausEndung = FORMAT_VON_ENDUNG[endungVon(p.pfad)];
      if (p.format && ausEndung && p.format !== ausEndung) ctx.addIssue({ code: "custom", message: `Format ${p.format} passt nicht zur Endung ${endungVon(p.pfad)}`, path: ["format"] });
      if (p.umfang !== undefined && p.ids !== undefined) ctx.addIssue({ code: "custom", message: "umfang oder ids, nicht beides", path: ["umfang"] });
    }),

  // Datei einlesen (import/ablauf.ts): je Teil ein Objekt, ein Verlaufsschritt. Läuft als Befehl mit quelle fern
  // (der Nutzer sieht es, Esc bricht ab); kaputte Datei → befehl_fehler.
  "datei.importieren": z.strictObject({
    pfad: Pfad("import"),
    erwarteterStand: Stand.optional(),
    einheit: z.enum(["datei", "mm", "cm", "m", "zoll"]).optional(),
    massstab: z.number().min(1e-6).max(1e6).optional(),
    achse: z.enum(["z", "y", "flach"]).optional(),
    bildAls: z.enum(["referenz", "relief"]).optional(),
    aufsBett: z.boolean().optional().describe("Auf die Grundebene (z = 0) legen"),
    ablage: z.enum(["rechts", "mittig", "datei"]).optional(),
    teile: z.enum(["einzeln", "zusammen"]).optional(),
    ebene: z.enum(["xy", "xz", "yz"]).optional(),
    bildBreite: z.number().min(0).max(10000).optional(),
    ausgabe: AusgabeParam,
  }),

  // PNG der 3D-Ansicht. Die sichtbare Kamera bleibt, wie sie ist (ansicht/einpassen gelten nur fürs Bild).
  // raster = vier Ansichten (iso, vorne, oben, rechts) 2 × 2 in breite × hoehe. quelle "fenster" = das ganze
  // Fenster wie gezeichnet (ohne ansicht/einpassen/bett/wuerfel).
  "ansicht.bild": z
    .strictObject({
      breite: z.number().int().min(PARAM_GRENZEN.bildMin).max(PARAM_GRENZEN.bildMax).optional().describe(`Pixel, Standard ${VORGABEN.bildBreite} (raster ${VORGABEN.rasterBreite})`),
      hoehe: z.number().int().min(PARAM_GRENZEN.bildMin).max(PARAM_GRENZEN.bildMax).optional().describe(`Pixel, Standard ${VORGABEN.bildHoehe} (raster ${VORGABEN.rasterHoehe})`),
      quelle: z.enum(["ansicht", "fenster"]).optional().describe("Standard ansicht"),
      ansicht: z.union([z.literal("aktuell"), Voreinstellung, z.literal("raster")]).optional().describe("Standard aktuell; raster = iso/vorne/oben/rechts in einem Bild"),
      einpassen: Einpassen.optional(),
      bett: z.boolean().optional().describe("Raster der Grundebene zeichnen, Standard true"),
      wuerfel: z.boolean().optional().describe("Ansichtswürfel zeichnen, Standard false"),
      pfad: Pfad("bild").optional().describe("PNG zusätzlich als Datei schreiben"),
      ueberschreiben: Ueberschreiben,
      daten: z.boolean().optional().describe("Mit pfad: PNG trotzdem im Ergebnis (Standard false)"),
      ...PRUEFBILD_FELDER,
    })
    .superRefine((p, ctx) => {
      if (p.quelle === "fenster") for (const k of ["ansicht", "einpassen", "bett", "wuerfel", ...PRUEFBILD_SCHLUESSEL] as const) if (p[k] !== undefined) ctx.addIssue({ code: "custom", message: `${k} gilt nicht für quelle fenster`, path: [k] });
      if (p.daten !== undefined && p.pfad === undefined) ctx.addIssue({ code: "custom", message: "daten gilt nur mit pfad", path: ["daten"] });
      pruefbildPruefen(p, ctx);
    }),
  // Ohne Params: Kamera lesen. Sonst setzen (ansicht oder position/ziel, dazu einpassen).
  "ansicht.kamera": z
    .strictObject({
      ansicht: Voreinstellung.optional(),
      position: Vec3.optional().describe("Kameraposition in Welt-mm"),
      ziel: Vec3.optional().describe("Blickziel in Welt-mm"),
      einpassen: Einpassen.optional(),
      uebergang: z.boolean().optional().describe("Weich fahren (Standard false)"),
    })
    .superRefine((p, ctx) => {
      if (p.ansicht && (p.position || p.ziel)) ctx.addIssue({ code: "custom", message: "ansicht oder position/ziel, nicht beides", path: ["ansicht"] });
      if (p.position && p.ziel && Math.hypot(p.position[0] - p.ziel[0], p.position[1] - p.ziel[1], p.position[2] - p.ziel[2]) < 1e-6) ctx.addIssue({ code: "custom", message: "position und ziel fallen zusammen", path: ["ziel"] });
    }),

  "meldungen.lesen": z.strictObject({
    seit: z.number().int().min(0).optional().describe("Nur Meldungen mit nr > seit"),
    max: z.number().int().min(1).max(PARAM_GRENZEN.meldungenMax).optional().describe(`Höchstens so viele, die neuesten (Standard ${VORGABEN.meldungenMax})`),
    // Fähigkeit meldungen.lesen.filter
    filter: LogFilter.optional(),
  }),

  // Parameter eines Erzeugers setzen und ohne Dialog neu rechnen: nur die genannten ändern sich. Ein
  // Verlaufsschritt; Ids, Namen, Platzierung und Farben bleiben, Satz-Partner rechnen mit. Fehler:
  // nicht_gefunden {was: "objekt"} · verboten (kein Erzeuger bzw. flach, nur lesbar – neuere Version oder unbekannte
  // Art –, skaliert/gespiegelt) · params {probleme: [{pfad: "parameter.<name>"}]} (unbekannt, falscher Typ, außerhalb
  // des Bereichs) · befehl_fehler {text, feld} (der Plan scheitert) · belegt (ein Befehl läuft) · stand_veraltet
  "erzeuger.schema": z.strictObject({ art: z.string().optional(), id: ObjRef.optional() }),
  "erzeuger.anlegen": z.strictObject({ art: z.string().min(1), parameter: z.record(z.string(), z.unknown()).optional(), name: z.string().min(1).max(200).optional(), als: AliasName.optional(), ablage: z.union([z.enum(["frei", "mitte"]), Vec3]).optional(), pruefen: z.boolean().optional(), ausgabe: AusgabeParam, notiz: Notiz }),
  "erzeuger.setzen": z.strictObject({
    id: ObjRef.describe("Körper mit Erzeuger: Id oder eindeutiger Name (szene.lesen: objekte[].erzeuger)"),
    parameter: z
      .record(ParamName, z.unknown())
      .refine((p) => Object.keys(p).length >= 1, "mindestens ein Parameter")
      .refine((p) => Object.keys(p).length <= PARAM_GRENZEN.erzeugerParameter, `höchstens ${PARAM_GRENZEN.erzeugerParameter} Parameter`)
      .describe("Nur die zu ändernden Parameter, z. B. { breite: 120 } – Namen wie in szene.lesen (erzeuger.parameter), Listen als JSON-Text"),
    trotzdem: z.boolean().optional(),
    erwarteterStand: Stand.optional(),
    ausgabe: AusgabeParam,
    pruefen: z.boolean().optional().describe("Probelauf: rechnen, berichten, zurücksetzen – kein Verlaufsschritt (Fähigkeit erzeuger.setzen.pruefen)"),
    notiz: Notiz, // Fähigkeit erzeuger.setzen.notiz (Live-Modus)
  }),

  // ── Objekte, Verlauf, Stapel ──
  // Ein Verlaufsschritt („Umbenennen: Platte“, „Ausrichten …“); laufender Befehl des Nutzers → belegt
  "objekt.aendern": z.strictObject({ ...ObjektAendernFelder, erwarteterStand: Stand.optional(), notiz: Notiz, ausgabe: AusgabeParam }).superRefine(objektAendernPruefen),
  "verlauf.liste": z.strictObject({
    max: z.number().int().min(1).max(PARAM_GRENZEN.verlaufMax).optional().describe(`Höchstens so viele, die neuesten (Standard ${VORGABEN.verlaufMax})`),
    ab: Ab,
  }),
  "verlauf.marke": z.strictObject({ name: z.string().min(1).max(100).optional() }),
  // Exakt zurück zur Marke – nie über die Schritte des Nutzers hinweg (verboten), außer auchNutzer (nur auf seinen Wunsch)
  "verlauf.zuruecksetzen": z.strictObject({ marke: z.string().min(1).max(64), auchNutzer: z.boolean().optional().describe("Auch über die Schritte des Nutzers hinweg – nur auf seinen ausdrücklichen Wunsch") }),
  // Viele Schritte = ein Verlaufsschritt; Fehler → zurück zur Marke (nicht über den Nutzer hinweg), stapel_fehler
  "stapel.ausfuehren": z.strictObject({
    schritte: z.array(StapelSchritt).min(1).max(PARAM_GRENZEN.stapelSchritte),
    name: z.string().min(1).max(200).optional().describe("Name des Verlaufsschritts (Standard „Claude: n Schritte“)"),
    beiFehler: z.enum(["zuruecksetzen", "stoppen"]).optional().describe("zuruecksetzen (Standard): alles zurück · stoppen: Angewendetes bleibt"),
    einSchritt: z.boolean().optional().describe("Ein Verlaufsschritt (Standard true); false: einzeln"),
    pruefen: z.boolean().optional().describe("Probelauf: rechnen, berichten, zurücksetzen"),
    aliase: z.record(z.string().max(80).regex(ALIAS_BEZUG, "Alias wie „$platte“ bzw. „$geh.deckel“"), ObjRef).optional().describe("Aliase aus früheren Aufrufen (MCP: sitzungsweit)"),
    erwarteterStand: Stand.optional(),
    warteBisFrei: WarteBisFrei,
    notiz: Notiz,
    ausgabe: AusgabeParam,
    zeitlimitS: z.number().int().min(1).max(900).optional().describe("Frist in s (Standard 600)"),
  }),
  // ── Rezepte ──
  // anlegen: Definition (name, parameter, schritte, ergebnis) oder eine Kopie (aus: Rezept-Id/-Name im Projekt bzw. „regal:<id>“
  // plus parameter mit Zahlen). Spielt mit den Startwerten ab – ein Verlaufsschritt „Rezept ‚Name‘“.
  "rezept.anlegen": z
    .strictObject({
      name: RezeptName.optional(),
      parameter: RezeptParameterListe.optional(),
      schritte: RezeptSchritte.optional(),
      ergebnis: RezeptErgebnis.optional(),
      aus: z.string().min(1).max(300).optional().describe("Rezept im Projekt (Id oder Name) oder „regal:<id>“ – ein weiteres Teil bzw. die Kopie aus dem Regal"),
      pruefen: z.boolean().optional().describe("Probelauf: rechnen, berichten, zurücksetzen"),
      erwarteterStand: Stand.optional(),
      ausgabe: AusgabeParam,
      notiz: Notiz,
    })
    .superRefine((p, ctx) => {
      if (p.aus !== undefined) {
        for (const k of ["schritte", "ergebnis"] as const) if (p[k] !== undefined) ctx.addIssue({ code: "custom", message: `${k} gilt nicht mit aus (das Rezept steht schon)`, path: [k] });
      } else {
        if (p.name === undefined) ctx.addIssue({ code: "custom", message: "name angeben (oder aus)", path: ["name"] });
        if (p.schritte === undefined) ctx.addIssue({ code: "custom", message: "schritte angeben (oder aus)", path: ["schritte"] });
      }
    }),
  "rezept.aufnehmen": z.strictObject({ name: RezeptName, parameter: RezeptParameterListe.optional(), notiz: Notiz }),
  "rezept.beenden": z.strictObject({ ergebnis: RezeptErgebnis.optional(), verwerfen: z.boolean().optional().describe("Aufnahme verwerfen: nichts wird gespeichert"), ausgabe: AusgabeParam, notiz: Notiz }),
  "rezept.lesen": z.strictObject({ id: z.string().min(1).max(300).optional().describe("Rezept (Id oder Name) oder ein Rezept-Teil; ohne: alle Rezepte kurz"), detail: z.enum(["kurz", "voll"]).optional().describe("voll: mit Schritten"), ab: z.number().int().min(0).optional().describe("Liste ab Eintrag n") }),
  "rezept.setzen": z.strictObject({
    id: z.string().min(1).max(300).optional().describe("Rezept-Teil (Id oder Name) – oder das Rezept, wenn es nur ein Teil davon gibt"),
    objekt: ObjRef.optional().describe("Rezept-Teil, wenn id das Rezept nennt"),
    parameter: z.record(z.string().min(1).max(40), z.union([zahl, z.string().max(200)])).refine((p) => Object.keys(p).length >= 1, "mindestens ein Parameter"),
    pruefen: z.boolean().optional().describe("Probelauf: rechnen, berichten, zurücksetzen"),
    erwarteterStand: Stand.optional(),
    ausgabe: AusgabeParam,
    notiz: Notiz,
  }),
  "rezept.aendern": z
    .strictObject({
      id: z.string().min(1).max(300).describe("Rezept (Id oder Name)"),
      name: RezeptName.optional(),
      schritte: RezeptSchritte.optional(),
      parameter: RezeptParameterListe.optional(),
      ergebnis: RezeptErgebnis.optional(),
      pruefen: z.boolean().optional(),
      erwarteterStand: Stand.optional(),
      ausgabe: AusgabeParam,
      notiz: Notiz,
    })
    .refine((p) => p.name !== undefined || p.schritte !== undefined || p.parameter !== undefined || p.ergebnis !== undefined, "name, schritte, parameter oder ergebnis angeben"),
  "rezept.loeschen": z.strictObject({ id: z.string().min(1).max(300), erwarteterStand: Stand.optional(), notiz: Notiz }),
  "rezept.ablegen": z.strictObject({ id: z.string().min(1).max(300), ueberschreiben: z.boolean().optional().describe("Gleichnamiges Rezept im Regal ersetzen – nur auf Wunsch des Nutzers"), notiz: Notiz }),
  "rezept.regal": z.strictObject({ ab: z.number().int().min(0).optional() }),
  "ereignisse.warten": z.strictObject({
    seit: z.number().int().min(0).optional().describe("Ereignisse mit nr > seit (aus letzte); ohne: das nächste"),
    arten: z.array(z.enum(EREIGNIS_ARTEN)).min(1).max(EREIGNIS_ARTEN.length).optional(),
    maxMs: z.number().int().min(0).max(PARAM_GRENZEN.wartenMaxMs).optional().describe(`So lange höchstens warten (Standard ${VORGABEN.wartenMs})`),
  }),
  "projekt.einfuegen": z.strictObject({ pfad: Pfad("projekt"), erwarteterStand: Stand.optional(), ausgabe: AusgabeParam }),
  "projekt.zuletzt": z.strictObject({ max: z.number().int().min(1).max(30).optional().describe("Höchstens so viele (Standard 10)") }),
  // Autosave des Startfensters zurückholen; verwerfen: true verwirft die Sicherung statt sie zu laden
  "projekt.wiederherstellen": z.strictObject({ verwerfen: z.boolean().optional().describe("Die Sicherung verwerfen statt laden") }),

  // ── Messen und Ansicht ──
  // Ein Ziel: was man an ihm allein misst; zwei: Abstand (exakt), Mitte–Mitte, Winkel, Kollision; wand: von a nach innen
  "messen": MessenParams.superRefine(messRegeln),
  // Ansicht des Nutzers: Ortho, Raster, Lineal, Maße schalten; hervorheben leuchtet dauerS lang und ist kein Verlaufsschritt
  "ansicht.anzeige": z
    .strictObject({
      projektion: z.enum(["ortho", "perspektive"]).optional(),
      raster: z.boolean().optional().describe("Raster am Boden zeigen"),
      lineal: z.boolean().optional().describe("Lineal oben/links (cm)"),
      masse: z.boolean().optional().describe("Maße an den Objekten zeigen"),
      hervorheben: Hervorheben.optional().describe("Diese Teile bzw. Objekte kurz aufleuchten lassen (Agentenfarbe) – die Auswahl bleibt"),
      dauerS: z.number().min(0.5).max(PARAM_GRENZEN.anzeigeS).optional().describe(`Sekunden, Standard ${VORGABEN.anzeigeS}`),
    })
    .superRefine((p, ctx) => {
      if (p.projektion === undefined && p.raster === undefined && p.lineal === undefined && p.masse === undefined && p.hervorheben === undefined) ctx.addIssue({ code: "custom", message: "projektion, raster, lineal, masse oder hervorheben angeben", path: [] });
      if (p.dauerS !== undefined && p.hervorheben === undefined) ctx.addIssue({ code: "custom", message: "dauerS gilt nur mit hervorheben", path: ["dauerS"] });
    }),
  // Die letzten Zeilen der Logdatei (Hauptprozess)
  "protokoll.lesen": z.strictObject({
    zeilen: z.number().int().min(1).max(PARAM_GRENZEN.logZeilen).optional().describe(`Höchstens so viele, die neuesten (Standard ${VORGABEN.logZeilen})`),
    filter: LogFilter.optional(),
  }),

  // ── Live-Modus ──
  "live.lesen": z.strictObject({}),
  // Nur auf Wunsch des Nutzers; was er selbst in der Leiste gewählt hat, gewinnt (das Ergebnis nennt es unter ignoriert)
  "live.setzen": z
    .strictObject({
      tempo: z.enum(LIVE_TEMPOS).optional().describe("lernen · normal · schnell · sofort"),
      zeiger: z.boolean().optional().describe("Zeiger zeigen"),
      kameraFolgen: z.boolean().optional().describe("Kamera passt neue Objekte weich ein"),
    })
    .superRefine((p, ctx) => {
      if (p.tempo === undefined && p.zeiger === undefined && p.kameraFolgen === undefined) ctx.addIssue({ code: "custom", message: "tempo, zeiger oder kameraFolgen angeben", path: [] });
    }),
  "live.auftrag": z
    .strictObject({
      titel: z.string().min(1).max(120).optional().describe("Titel der Arbeit, z. B. „Handyhalter 78 mm“"),
      fertig: z.literal(true).optional().describe("Fertig melden – die Leiste bietet „Alles zurück“"),
    })
    .superRefine((p, ctx) => {
      if (p.titel === undefined && p.fertig === undefined) ctx.addIssue({ code: "custom", message: "titel oder fertig angeben", path: [] });
      if (p.titel !== undefined && p.fertig !== undefined) ctx.addIssue({ code: "custom", message: "titel oder fertig, nicht beides", path: ["fertig"] });
    }),
  // Nach einem Stopp – nur mit dem OK des Nutzers (Elicitation im MCP bzw. ausdrücklich im Chat)
  "live.freigeben": z.strictObject({}),
  // Übergabe aus der unsichtbaren Instanz: die Leiste fragt den Nutzer, er wählt; die App führt die Wahl selbst aus
  "live.uebergabe": z.strictObject({
    pfad: Pfad("projekt"),
    name: z.string().min(1).max(200).describe("Name des Teils bzw. Projekts, wie der Nutzer es sieht"),
    fristS: z.number().int().min(1).max(120).optional().describe("So lange auf die Wahl des Nutzers warten (Standard 120)"),
    wahl: z.enum(["einfuegen", "oeffnen"]).optional().describe("Der Nutzer hat schon gewählt (im Chat): die App führt es aus wie aus der Leiste – ohne Frage"),
  }),
  // 1.1: ohne a alles gegen alles; a allein untereinander; a + b gegeneinander (b „rest“: alle übrigen)
  "kollisionen.pruefen": KollisionenParams.superRefine(kollisionsRegeln),
  // 1.4 Voll-CAD: Globale Parameter & Baugruppen
  "parameter.lesen": z.strictObject({}),
  "parameter.setzen": z
    .strictObject({
      name: z.string().min(1).max(120).optional(),
      ausdruck: z.union([z.string().min(1).max(500), z.number().finite()]).optional(),
      werte: z.record(z.string().min(1).max(120), z.union([z.string().min(1).max(500), z.number().finite()])).optional(),
      erwarteterStand: Stand.optional(),
    })
    .refine((p) => (p.name !== undefined && p.ausdruck !== undefined) || (p.werte !== undefined && Object.keys(p.werte).length > 0), "name + ausdruck oder werte angeben"),
  "parameter.entfernen": z.strictObject({
    name: z.string().min(1).max(120),
    erwarteterStand: Stand.optional(),
  }),
  "baugruppe.lesen": z.strictObject({
    mitStueckliste: z.boolean().optional(),
    umfang: z.enum(["sichtbar", "auswahl", "alle"]).optional(),
  }),
} as const satisfies Record<Methode, z.ZodType<Record<string, unknown>>>;

export type Params<M extends Methode> = z.infer<(typeof PARAMS)[M]>;

// Deutsche Texte der Params-Prüfung – je Aufruf statt global (z.config), damit die App ihre eigenen
// zod-Texte behält: unbekannter Schlüssel → der nächste erlaubte (Editierdistanz, aliase.ts) samt allen erlaubten,
// falscher Typ → erwarteter Typ, Aufzählung → erlaubte Werte. Eigene Texte der Schemas (refine, union) gehen vor.
const TYP_NAME: Record<string, string> = { number: "eine Zahl", string: "ein Text", boolean: "true oder false", array: "eine Liste [..]", object: "ein Objekt {..}", tuple: "eine Liste [x, y, z]", int: "eine ganze Zahl" };
const typVon = (x: unknown) => (x === undefined ? "nichts" : x === null ? "null" : Array.isArray(x) ? "eine Liste" : typeof x === "object" ? "ein Objekt" : typeof x === "string" ? `„${x.length > 20 ? `${x.slice(0, 19)}…` : x}“` : String(x));
export const fehlerKarte: z.core.$ZodErrorMap = (iss) => {
  switch (iss.code) {
    case "unrecognized_keys": {
      const shape = (iss.inst as { _zod?: { def?: { shape?: Record<string, unknown> } } } | undefined)?._zod?.def?.shape;
      const erlaubt = Object.keys(shape ?? {});
      const k = String(iss.keys[0] ?? "");
      const n = naechster(k, erlaubt);
      return `unbekannter Schlüssel „${k}“${iss.keys.length > 1 ? ` (und ${iss.keys.length - 1} weitere)` : ""}${erlaubt.length ? `${n ? ` – meintest du „${n}“?` : " –"} Erlaubt: ${erlaubt.join(", ")}` : ""}`;
    }
    case "invalid_type":
      if (iss.input === undefined) return `fehlt – erwartet ${TYP_NAME[iss.expected] ?? iss.expected}`;
      return `erwartet ${TYP_NAME[iss.expected] ?? iss.expected}, bekommen ${typVon(iss.input)}`;
    case "invalid_value":
      return `erlaubt: ${iss.values.map((v) => (typeof v === "string" ? `„${v}“` : String(v))).join(", ")} – bekommen ${typVon(iss.input)}`;
    case "too_small":
      return iss.origin === "array" ? `mindestens ${String(iss.minimum)} Einträge` : iss.origin === "string" ? `mindestens ${String(iss.minimum)} Zeichen` : `mindestens ${String(iss.minimum)}${iss.inclusive === false ? " (ausschließlich)" : ""}`;
    case "invalid_key":
      return `ungültiger Schlüssel${iss.issues[0]?.message ? ` – ${iss.issues[0].message}` : ""}`;
    case "too_big":
      return iss.origin === "array" ? `höchstens ${String(iss.maximum)} Einträge` : iss.origin === "string" ? `höchstens ${String(iss.maximum)} Zeichen` : `höchstens ${String(iss.maximum)}${iss.inclusive === false ? " (ausschließlich)" : ""}`;
  }
  return undefined;
};

// Prüfen für Verteiler und Client. `PARAMS[m].safeParse` mit einem Union-Typ für m übersteigt die Typtiefe
// (TS2589) – darum über die verallgemeinerte Tabelle. Probleme im Format von FehlerDaten["params"].
const PARAMS_ALLGEMEIN: Readonly<Record<Methode, z.ZodType<Record<string, unknown>>>> = PARAMS;
export function paramsPruefen<M extends Methode>(m: M, roh: unknown): { ok: true; params: Params<M> } | { ok: false; probleme: ProblemBild[] } {
  const r = PARAMS_ALLGEMEIN[m].safeParse(roh ?? {}, { error: fehlerKarte });
  if (r.success) return { ok: true, params: r.data as Params<M> };
  return { ok: false, probleme: probleme(r.error.issues) };
}

// zod-Probleme → {pfad, text}; ein unbekannter Schlüssel steht unter seinem eigenen Namen (nicht unter dem Objekt)
export function probleme(issues: readonly z.core.$ZodIssue[]): ProblemBild[] {
  return issues.map((i) => ({ pfad: [...i.path, ...(i.code === "unrecognized_keys" && i.keys[0] !== undefined ? [i.keys[0]] : [])].map(String).join("."), text: i.message }));
}

// ── Ergebnisse je Methode ────────────────────────────────────────────────────────────────────────────────

// Ohne ausgabe/detail (Standard der Methode) – die kurzen Formen stehen in ergebnisse.ts (KurzErgebnisse)
export interface FernErgebnisse {
  "hallo": Hallo;
  "status": Status;
  "app.beenden": { beendet: true };
  "fenster.setzen": FensterBild;
  "szene.lesen": SzeneBild;
  "objekt.info": ObjektInfoBild;
  "teile.suchen": TeileErgebnis;
  "auswahl.setzen": { auswahl: AuswahlBild; stand: number };
  "befehle.liste": { befehle: BefehlBeschreibung[] };
  "befehl.ausfuehren": BefehlErgebnis;
  "befehl.antworten": BefehlErgebnis;
  "befehl.anforderung": { befehl: BefehlLaufBild | null; anforderung: AnforderungBild | null; fernOffen: FernOffenBild | null };
  "befehl.abbrechen": { abgebrochen: boolean; befehl: BefehlLaufBild | null }; // befehl: was lief bzw. läuft
  "verlauf.lesen": VerlaufBild & import("../szene/verlauf.ts").VerlaufSchritte;
  "verlauf.springen": VerlaufBild & import("../szene/verlauf.ts").VerlaufSchritte & { gesprungen: boolean };
  "verlauf.rueckgaengig": VerlaufBild & { ausgefuehrt: number }; // weniger als verlangt, wenn der Verlauf endet
  "verlauf.wiederholen": VerlaufBild & { ausgefuehrt: number };
  "projekt.neu": { projekt: ProjektBild; stand: number };
  "projekt.oeffnen": { projekt: ProjektBild; objekte: number; stand: number };
  "projekt.speichern": { pfad: string; bytes: number; objekte: number };
  // hinweise: nur Geometrie, z. B. „Magnettaschen: Oberkante z = 4,2 mm – Pause im Slicer setzen“
  // jeObjekt: dateien = alle geschriebenen (pfad die erste); objekte = die exportierten Teile mit Namen
  "export.datei": { pfad: string; format: FernExportFormat; bytes: number; koerper: string[]; flach?: boolean; hinweise?: string[]; dateien?: string[]; objekte?: { id: string; name: string }[] };
  "datei.importieren": { pfad: string; koerper: { id: string; name: string; volumen: number }[]; warnungen: string[]; stand: number; format?: string; objekte?: { id: string; name: string; art: "koerper" | "netz" | "kurve" | "referenzbild" }[] };
  "ansicht.bild": BildErgebnis;
  "ansicht.kamera": KameraBild;
  "meldungen.lesen": { meldungen: Meldung[]; letzte: number }; // letzte: höchste vergebene nr (für seit)
  "messen": MessenBild;
  "ansicht.anzeige": AnzeigeBild;
  "protokoll.lesen": ProtokollBild;
  "erzeuger.schema": { erzeuger: { art: string; version: number; parameter: Record<string, unknown>; standard: Record<string, unknown>; rollen: string[] }[] };
  "erzeuger.anlegen": import("./ergebnisse.ts").BefehlKurz;
  "erzeuger.setzen": ErzeugerSetzenBild;
  "objekt.aendern": { name: string; neu: string[]; geaendert: string[]; entfernt: string[]; objekte: ObjektBild[]; warnungen: string[]; stand: number };
  "verlauf.liste": VerlaufListeBild;
  "verlauf.marke": { marke: string; stand: number };
  "verlauf.zuruecksetzen": VerlaufBild & { zurueckgesetzt: true };
  "stapel.ausfuehren": StapelErgebnis;
  "rezept.anlegen": RezeptBild;
  "rezept.aufnehmen": RezeptBild;
  "rezept.beenden": RezeptBild;
  "rezept.lesen": RezeptBild;
  "rezept.setzen": RezeptBild;
  "rezept.aendern": RezeptBild;
  "rezept.loeschen": RezeptBild;
  "rezept.ablegen": RezeptBild;
  "rezept.regal": RezeptBild;
  "ereignisse.warten": { ereignisse: EreignisBild[]; letzte: number; stand: number; mehr?: true };
  "projekt.einfuegen": { pfad: string; neu: string[]; objekte: ObjektBild[]; umbenannt: number; warnungen: string[]; stand: number };
  "projekt.zuletzt": { projekte: { pfad: string; name: string; zeit: string }[] };
  "projekt.wiederherstellen": { wiederhergestellt: boolean; verworfen?: true; projekt: ProjektBild; objekte: number; stand: number };
  "live.lesen": LiveBild;
  "live.setzen": LiveBild & { ignoriert?: { was: string; grund: string }[] };
  "live.auftrag": LiveBild;
  "live.freigeben": LiveBild;
  // wahl: einfuegen · oeffnen · spaeter (der Nutzer hat vertagt) · wartet (Frist um, die Leiste fragt weiter)
  "live.uebergabe": { wahl: "einfuegen" | "oeffnen" | "spaeter" | "wartet"; pfad: string; name: string; neu?: string[]; stand?: number; ersetzt?: true; grund?: string };
  "kollisionen.pruefen": KollisionenBild;
  "parameter.lesen": { variablen: { name: string; ausdruck: string; wert?: number; fehler?: string; bezuege: number }[]; stand: number };
  "parameter.setzen": { ok: true; stand: number; variablen: { name: string; ausdruck: string; wert?: number; fehler?: string; bezuege: number }[]; geaendert: string[]; warnungen?: string[] };
  "parameter.entfernen": { ok: true; stand: number; entfernt: string; variablen: { name: string; ausdruck: string; wert?: number; fehler?: string; bezuege: number }[] };
  "baugruppe.lesen": {
    stand: number;
    komponenten: { id: string; name: string; objekte: string[]; instanzen: number }[];
    gelenke: { id: string; name: string; art: string; a: string; b: string; wert: number; versatz?: number; min?: number; max?: number }[];
    explosion?: { art: string; faktor: number; teile: number };
    stueckliste?: {
      positionen: { pos: number; name: string; anzahl: number; masseMm: [number, number, number]; volumenCm3: number; werkstoffName: string; einzelMasseG: number | null; gesamtMasseG: number | null }[];
      teileGesamt: number;
      volumenGesamtCm3: number;
      masseGesamtG: number | null;
    };
  };
}
// Rezepte: immer { ok: true, … } – lesen/regal mit rezepte, die Änderungen mit rezept, objekte (kurz), werte, stand
export type RezeptBild = { ok: true; stand: number; [schluessel: string]: unknown };
export type Ergebnis<M extends Methode> = FernErgebnisse[M];

// ── Instanzen finden und starten ─────────────────────────────────────────────────────────────────────────
// Standard („andocken“): an das laufende, sichtbare Fenster des Nutzers – er sieht zu, Esc bricht ab. Läuft keins,
// startet der Client Formwerk sichtbar und dockt an. Auf Wunsch („unsichtbar“): eine eigene Instanz ohne
// Fenster mit eigenem Nutzerordner und eigenem Socket; sie endet mit dem Client.
// Socket der normalen Instanz: $XDG_RUNTIME_DIR/formwerk/fern.sock (ohne XDG_RUNTIME_DIR: <tmp>/formwerk-<uid>/),
// daneben das Sidecar fern.json – Regeln in electron/fern/server.cjs (socketAusUmgebung, sidecarZu).
export type StartModus = "andocken" | "unsichtbar" | "nie"; // nie: nur verbinden

export const FERN_UMGEBUNG = Object.freeze({
  socket: "FORMWERK_FERN_SOCKET", // App: hier binden (statt Standard) · Client: hierhin verbinden bzw. damit starten
  fern: "FORMWERK_FERN", // App: "0" schaltet die Fernsteuerung ab
  kennung: "FORMWERK_FERN_KENNUNG", // App: ins Sidecar/hallo – der Client erkennt so seine gestartete Instanz
  unsichtbar: "FORMWERK_UNSICHTBAR", // App: "1" = ohne Fenster, Dialoge gesperrt, FORMWERK_NUTZERDATEN gilt auch ohne Testmodus
  nutzerdaten: "FORMWERK_NUTZERDATEN", // App: userData-Ordner (vor dem Single-Instance-Lock gesetzt)
  dist: "FORMWERK_DIST", // App: anderer Build-Ordner (Proben)
  start: "FORMWERK_START", // Client: StartModus, Standard andocken
  app: "FORMWERK_APP", // Client: Programm zum Starten (Pfad oder „entwicklung“)
} as const);

// Zusatzschalter für die unsichtbare Instanz (bewährt aus e2e/app.ts)
export const UNSICHTBAR_ARGS = Object.freeze(["--ozone-platform=headless", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] as const);

// fern.json neben dem Socket (0600): Transport schreibt app … gestartet, der Kleber liefert den Rest (sidecarDaten)
export interface FernSidecar {
  app: "formwerk";
  version: string;
  protokoll: number;
  pid: number;
  socket: string;
  gestartet: string; // ISO
  unsichtbar: boolean;
  kennung: string | null;
  nutzerdaten: string; // userData der Instanz
  // ab v2: was die Instanz kann – der MCP stellt danach seine Werkzeugliste zusammen, ohne zu verbinden
  methoden?: string[];
  faehigkeiten?: string[];
}

// ── Kleber ⇄ Oberfläche (intern) ─────────────────────────────────────────────────────────────────────────
// MessagePort wie beim Kern-Port. Clients erreichen _intern.* nie (der Transport kennt sie nicht).
// Hauptprozess-Methoden prüfen ihre Params nicht selbst: der Kleber reicht sie (Pfad schon geprüft und absolut)
// im _intern-Aufruf mit, die Oberfläche prüft sie mit PARAMS[methode] und wirft wie sonst „params“.
export interface FernClientInfo {
  id: number; // Verbindung
  name: string; // aus hallo.client
  cwd: string | null;
}
export type PortAnOberflaeche =
  | { art: "anfrage"; nr: number; methode: Methode | InterneMethode; params: unknown; client: FernClientInfo; zeitlimitMs: number }
  | { art: "abbrechen"; nr: number; grund: AbbruchDurch }
  | { art: "clients"; clients: { id: number; name: string }[] }; // Anzeige „ferngesteuert“; Verbindung weg → offene Fernbefehle dieses Clients abbrechen
export type PortAnKleber =
  | { art: "ergebnis"; nr: number; ergebnis: unknown }
  // Fortschritt eines laufenden Aufrufs (anteil 0…1 monoton, fehlt: nur Text) → $/fortschritt an den Client
  | { art: "fortschritt"; nr: number; anteil?: number; text: string }
  | { art: "fehler"; nr: number; kuerzel: FernFehlerCode; text: string; daten?: Record<string, unknown> }
  | { art: "bereit"; bereit: boolean }; // Kern bereit (für hallo ohne Rundreise)

export interface OberflaechenStatus {
  oberflaeche: 2;
  bereit: boolean;
  kern: KernBild | null;
  projekt: ProjektBild;
  befehl: BefehlLaufBild | null;
  stand: number;
  fernOffen: FernOffenBild | null;
  live?: LiveBild;
}
export interface InterneMethoden {
  "_intern.status": { params: Record<string, never>; ergebnis: OberflaechenStatus };
  // app.beenden: hält Stopp und Pause des Nutzers ein (Live-Modus), bevor der Hauptprozess beendet
  "_intern.beendenFreigabe": { params: Record<string, never>; ergebnis: Record<string, never> };
  // projekt.oeffnen: Datei liest der Kleber (dateiLesen), laden die Oberfläche
  "_intern.projektLaden": { params: { params: Params<"projekt.oeffnen">; daten: Uint8Array }; ergebnis: Ergebnis<"projekt.oeffnen"> };
  // projekt.speichern: Bytes aus der Oberfläche; `marke` = stand beim Schreiben. Nach atomarSchreiben meldet der
  // Kleber _intern.projektGespeichert – erst dann gilt genau dieser Zustand als gespeichert.
  "_intern.projektDaten": { params: { params: Params<"projekt.speichern"> }; ergebnis: { daten: Uint8Array; name: string; pfad: string | null; objekte: number; marke: number } };
  "_intern.projektGespeichert": { params: { pfad: string; marke: number }; ergebnis: { projekt: ProjektBild } };
  // dateien: bei jeObjekt je Teil eine (Name aus dem Teil, der Kleber legt sie neben pfad), sonst fehlt es
  "_intern.exportDaten": { params: { params: Params<"export.datei"> }; ergebnis: { daten: Uint8Array; format: FernExportFormat; koerper: string[]; flach: boolean; hinweise: string[]; dateien?: { name: string; daten: Uint8Array }[]; objekte?: { id: string; name: string }[] } };
  // projekt.einfuegen: Datei liest der Kleber, einfügen die Oberfläche (ein Schritt)
  "_intern.projektEinfuegen": { params: { params: Params<"projekt.einfuegen">; daten: Uint8Array }; ergebnis: Ergebnis<"projekt.einfuegen"> };
  // datei.importieren: Datei liest der Kleber (dateiLesen), importiert die Oberfläche als Befehl (werkzeuge/datei.ts)
  "_intern.dateiImport": { params: { params: Params<"datei.importieren">; daten: Uint8Array }; ergebnis: Ergebnis<"datei.importieren"> };
  // ansicht.bild mit quelle "ansicht"; bei "fenster" prüft der Kleber per _intern.pruefen und nimmt capturePage
  "_intern.bild": { params: { params: Params<"ansicht.bild"> }; ergebnis: { png: Uint8Array; breite: number; hoehe: number; kamera: KameraBild; kacheln?: KachelBild[]; stand?: number; warnungen?: string[] } };
  "_intern.pruefen": { params: { methode: Methode; params: unknown }; ergebnis: Record<string, never> };
}
export type InterneMethode = keyof InterneMethoden;

// ── Abgleich mit rahmen.ts zur Übersetzungszeit ──────────────────────────────────────────────────────────
// Bricht `tsc`, sobald der Befehls-Rahmen ein Feld dazubekommt, umbenennt oder anders typisiert, das über den
// Draht geht – dann gehört es hier (additiv!) nachgezogen. UI-eigene Felder (kompakt, ort, abschnitt der Gruppe) bleiben draußen.

type Gleich<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Erwarte<T extends true> = T;
type AnforderungsDaten = "hinweis" | "punkt" | "felder" | "fertigErlaubt" | "basis" | "achse" | "achsen" | "wahl" | "gruppen" | "info" | "fang" | "quelle" | "abgelehnt" | "rueckgaengig";
// Nur für die Oberfläche (Greifen) – Skripte geben fertige Punkte und Zahlen
type NurOberflaeche = "beiBewegung" | "beiEingabe" | "beantworten" | "zug" | "zugEbene" | "fangOhne" | "raster" | "feldStart" | "zeichenEbene" | "basisHilfslinien" | "strich" | "schritt" | "okText";
// Seit 0.8.6 (druckerfrei) heißt Feld.profilwert startwert; das Abbild trägt startwert, nie profilwert.
// erweitert (Einklappen unter „Mehr“) und formel (UI-Bindung) gehen nicht über den Draht.
type FeldKern = Omit<Feld, "profilwert" | "startwert" | "erweitert" | "formel">;

export type RahmenAbgleich = [
  Erwarte<Gleich<Quelle, FernQuelle>>,
  // „strich“ (Trimmen per Ziehen) gibt es nur an der Oberfläche; Rezepte schreiben ihn als Klicks (rezepte/direkt.ts)
  Erwarte<Gleich<Exclude<Antwort["art"], "strich">, "punkt" | "werte" | "fertig" | "achse" | "wahl" | "feld" | "text">>,
  Erwarte<Gleich<Exclude<keyof Punkt, "roh" | "fein" | "frei" | "quelle" | "fangText" | "bildschirm">, "p" | "fang" | "objekt" | "tag" | "normale">>,
  Erwarte<Gleich<keyof Extract<Antwort, { art: "wahl" }>, "art" | "wert" | "gruppe">>,
  Erwarte<Gleich<Extract<Antwort, { art: "achse" }>["achse"], z.infer<typeof AchseAntwort>["achse"]>>,
  Erwarte<Gleich<Exclude<keyof Extract<Antwort, { art: "feld" }>, "formel">, "art" | "feld" | "wert">>,
  Erwarte<Gleich<FeldWert, z.infer<typeof FeldAntwort>["wert"]>>,
  Erwarte<Gleich<keyof Extract<Antwort, { art: "text" }>, "art" | "text">>,
  Erwarte<Gleich<Exclude<keyof Anforderung, NurOberflaeche>, AnforderungsDaten>>,
  Erwarte<Gleich<AnforderungsDaten, Exclude<keyof AnforderungBild, "befehl" | "beispiel">>>,
  Erwarte<Gleich<keyof FeldKern, Exclude<keyof FeldBild, "startwert">>>,
  Erwarte<Gleich<FeldKern, Omit<FeldBild, "startwert">>>,
  Erwarte<Gleich<keyof WahlOption, keyof WahlOptionBild>>,
  Erwarte<Gleich<WahlOption, WahlOptionBild>>,
  Erwarte<Gleich<Exclude<keyof WahlGruppe, "kompakt" | "ort" | "abschnitt" | "liste" | "erweitert">, keyof WahlGruppeBild>>, // liste (1.1), erweitert: nur Darstellung
  Erwarte<Gleich<InfoZeile, InfoZeileBild>>,
  Erwarte<Gleich<keyof LaufErgebnis, keyof LaufBild>>,
  Erwarte<Gleich<LaufErgebnis["status"], LaufBild["status"]>>,
  Erwarte<Gleich<NonNullable<Anforderung["abgelehnt"]>, NonNullable<AnforderungBild["abgelehnt"]>>>,
  Erwarte<Gleich<NonNullable<Anforderung["achse"]>, NonNullable<AnforderungBild["achse"]>>>,
  Erwarte<Gleich<keyof FernErgebnisse, Methode>>,
  Erwarte<Gleich<Gruppe, BefehlGruppe>>, // Befehlsgruppen der Oberfläche = befehle.liste
];
