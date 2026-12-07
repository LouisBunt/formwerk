// Netzkörper und ihre Reparatur: gemeinsame Typen von Netz-Kern
// (netz.ts, reparatur.ts, manifold.ts, logik.ts – laufen im Worker oder in Node) und Oberfläche (dienst.ts, objekte.ts).
//
// Ein Netz ist eine Dreiecksliste mit geteilten Punkten (NetzDaten aus szene.ts): Float32 x y z je Punkt, Uint32
// a b c je Dreieck, Windung gegen den Uhrzeigersinn von außen gesehen (wie STL, 3MF und manifold-3d).

import type { NetzDaten } from "../szene/szene.ts";

export type { NetzDaten };

// Grenzen: darüber wird gar nicht erst gerechnet, sondern klar gemeldet
export const GRENZE_DREIECKE = 5_000_000;
export const GRENZE_PUNKTE = 3 * GRENZE_DREIECKE; // Dreieckssuppe: drei Punkte je Dreieck

export type NetzFehlerArt =
  | "leer" // nach dem Aufräumen bleibt kein Dreieck (leeres Ergebnis ist immer ein Fehler, wie in Blender)
  | "ungueltig" // Längen passen nicht (Punktzahl, Dreieckszahl)
  | "nicht-manifold" // offen, Mehrfachkanten oder gegenläufige Windung – reparierbar
  | "zu-gross" // mehr als GRENZE_DREIECKE oder manifold-3d: ResultTooLarge
  | "speicher" // WASM-Heap erschöpft
  | "abgebrochen"
  | "unbekannt";

// Fehler mit Operand (Boolean: welcher Eingang, 0-basiert) und Reparatur-Angebot – nie still
export class NetzFehler extends Error {
  art: NetzFehlerArt;
  operand: number | undefined;
  reparierbar: boolean;
  code: string; // wie Kern-Fehler: der Befehlsrahmen erkennt „abgebrochen“ und meldet den Rest mit Code
  constructor(art: NetzFehlerArt, text: string, o: { operand?: number; reparierbar?: boolean } = {}) {
    super(text);
    this.name = "NetzFehler";
    this.art = art;
    this.code = art === "abgebrochen" ? "abgebrochen" : art === "zu-gross" || art === "speicher" || art === "unbekannt" ? "geometrie_fehlgeschlagen" : "ungueltige_eingabe";
    this.operand = o.operand;
    this.reparierbar = o.reparierbar ?? art === "nicht-manifold";
  }
}

// Über die Worker-Grenze reist ein Fehler als Daten
export interface NetzFehlerDaten {
  art: NetzFehlerArt;
  text: string;
  operand?: number;
  reparierbar: boolean;
}
export const fehlerDaten = (e: unknown): NetzFehlerDaten =>
  e instanceof NetzFehler
    ? { art: e.art, text: e.message, ...(e.operand !== undefined && { operand: e.operand }), reparierbar: e.reparierbar }
    : { art: "unbekannt", text: e instanceof Error ? e.message : String(e), reparierbar: false };
export const fehlerAusDaten = (d: NetzFehlerDaten): NetzFehler => new NetzFehler(d.art, d.text, { operand: d.operand, reparierbar: d.reparierbar });

// Was beim Einlesen/Aufbereiten auffiel (Zähler für Import-Bericht und Eigenschaften)
export interface Aufbereitung {
  verschweisst: number; // Punkte, die exakt (bitgleich) mit einem anderen zusammenfielen
  nichtEndlich: number; // Dreiecke mit NaN/∞-Punkt, verworfen
  indexFehler: number; // Dreiecke mit Index außerhalb, verworfen
  degeneriert: number; // Dreiecke mit doppeltem Punkt (nach dem Schweißen), verworfen
  doppelt: number; // gleichsinnige Duplikate, verworfen
  gegensinnig: number; // Paare gegensinniger Duplikate = innere Doppelflächen (gemeldet, nicht still gelöscht)
  losePunkte: number; // Punkte ohne Dreieck, entfernt
}

// Zustand eines Netzes (Manifold-Prüfung und Maße), alles in den Einheiten des Netzes (mm)
export interface NetzPruefung {
  punkte: number;
  dreiecke: number;
  offeneKanten: number; // Kanten mit nur einem Dreieck
  mehrfachKanten: number; // Kanten mit mehr als zwei Dreiecken
  falscheKanten: number; // Kanten, deren zwei Dreiecke sie gleichsinnig durchlaufen (Windung uneinheitlich)
  flach: number; // Dreiecke ohne Fläche (kollinear), nur gezählt
  teile: number; // Zusammenhangskomponenten
  geschlossen: boolean; // keine offene, mehrfache oder falsche Kante – das ist „manifold“ im Sinn von manifold-3d
  volumen: number; // vorzeichenbehaftet (negativ: Windung nach innen)
  flaeche: number;
  min: [number, number, number];
  max: [number, number, number];
}

export interface NetzBericht extends NetzPruefung {
  aufbereitung: Aufbereitung;
}

// Reparaturkette (Reihenfolge wie Blender „Make Manifold“): Zähler je Schritt, vorher/nachher
export interface ReparaturBericht {
  vorher: NetzPruefung;
  nachher: NetzPruefung; // volumen: nur geschlossene Teile – eine offene Fläche umschließt nichts
  schritte: {
    aufbereitung: Aufbereitung;
    innenflaechen: number; // entfernte Dreiecke gegensinniger Paare
    nahGeschweisst: number; // Punkte, nach Abstand verschweißt (Toleranz relativ zur Diagonale)
    flach: number; // Dreiecke ohne Fläche aufgelöst (Nachbar an der langen Kante am mittleren Punkt geteilt)
    loecher: number; // geschlossene Randschleifen
    lochDreiecke: number;
    umgedreht: number; // Dreiecke mit angeglichener Windung
    teileGewendet: number; // Teile mit falschem Volumenvorzeichen (Hohlräume innen negativ), ganz umgedreht
    aufgetrennt: number; // Kanten mit mehr als zwei Dreiecken, in Paare aufgetrennt (nur Punkte verdoppelt)
    // Teile ohne Dicke (offene Platte, aufgetrennte Klinge): Füllen ergäbe ein Blech mit Volumen 0 – sie bleiben offen
    // („Fläche ohne Dicke bleibt offen – Druckfertig verdickt sie“)
    flaechenOhneDicke: number;
  };
  toleranz: number;
  durchlaeufe: number;
  hautEntfernt?: boolean; // nur im Hauptprozess: Skelett und Hautgewichte fielen weg, weil sich Punkte änderten
}

export type BooleanNetzArt = "vereinen" | "abziehen" | "schneiden";

// Ein Eingang eines Booleans: Netz in eigener Lage plus Matrix (spaltenweise, wie three.js) in die gemeinsame Lage
export interface NetzOperand {
  netz: NetzDaten;
  matrix?: number[];
}

// Ebene: Punkte p mit n·p = abstand; „oben“ ist die Seite, in die n zeigt
export interface NetzEbene {
  normale: [number, number, number];
  abstand: number;
}

// Für die Anzeige aufbereitet (anzeigenetz.ts): Punkte an scharfen Kanten aufgetrennt, je Punkt eine Normale,
// Kanten als Strecken (Paare von Punkten)
export interface AnzeigeNetz {
  positionen: Float32Array;
  normalen: Float32Array;
  indizes: Uint32Array;
  kanten: Float32Array; // x y z x y z je Strecke
  kantenGekappt: boolean; // mehr scharfe Kanten als ANZEIGE_KANTEN_MAX – der Rest fehlt
}
