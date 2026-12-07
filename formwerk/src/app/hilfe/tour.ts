// Einführung (1.0): sechs Schritte, jeder hebt ein echtes Element der Oberfläche hervor. `ziele` sind
// CSS-Auswahlen der Reihe nach – das erste sichtbare gewinnt (die vier Anordnungen haben nicht alles an derselben Stelle;
// in der Werkbank etwa steckt das Rechteck in der eingeklappten Werkzeugleiste). Findet sich nichts, steht die Karte in
// der Mitte. Tasten im Text als {befehl.id} (inhalt.ts textTeile): es gilt die gebundene Taste.
// Die Texte sind das Erste, was ein Anfänger liest – ohne Fachwörter (befehle/woerter.ts, scripts/alltagssprache-test.ts).

import type { Rechteck } from "./tipp.ts";
import { tr } from "../../sprache/sprache.ts";

export interface TourSchritt {
  id: string;
  titel: string;
  text: string;
  ziele: readonly string[];
}

export const TOUR: readonly TourSchritt[] = Object.freeze([
  {
    id: "suche",
    titel: tr("Willkommen! Alles beginnt mit der Suche"),
    text: tr("{befehle.suchen} öffnet die Befehlssuche. Tipp, was du vorhast – „Rechteck“, „Loch“, auch englisch wie „box“ – und Enter startet den Befehl."),
    ziele: ["[data-befehl-suche]"],
  },
  {
    id: "zeichnen",
    titel: tr("Zeichnen"),
    text: tr("Rechteck, Kreis oder Linienzug zeichnest du auf den Boden oder auf eine Fläche. Klick setzt Punkte, getippte Zahlen geben genaue Maße („40 20“, Enter)."),
    ziele: ['[data-befehl="kurven.rechteck"]', '[data-befehl^="kurven."]', '[data-testid="werkzeugleiste"]', '[data-testid="was-tun"]'],
  },
  {
    id: "hochziehen",
    titel: tr("Hochziehen"),
    text: tr("Aus einer Fläche wird mit {koerper.hochziehen} ein Körper: Fläche anklicken, ziehen oder die Höhe tippen, Enter. Genauso drückst du eine Fläche hinein."),
    ziele: ['[data-befehl="koerper.hochziehen"]', '[data-testid="werkzeugleiste"]', '[data-testid="was-tun"]'],
  },
  {
    id: "szene",
    titel: tr("Deine Teile"),
    text: tr("In der Teileliste steht alles, was du baust. Klick wählt ein Teil, das Auge blendet es aus, ein Doppelklick auf ein fertiges Teil ändert seine Maße."),
    ziele: ['[data-testid="outliner"]', '[data-testid="status-chip"]'],
  },
  {
    id: "export",
    titel: tr("Ab in den Slicer"),
    text: tr("Fertig? Mit {datei.exportieren} speicherst du dein Teil als 3MF oder STL für deinen Slicer – in „Geführt“ heißt der Knopf dafür „Für den Slicer speichern“. Formwerk kennt keinen Drucker: Maße gelten genau wie eingegeben."),
    ziele: ['[data-befehl="datei.exportieren"]', '[data-testid="menue-datei"]', '[data-testid="kopf-menue"]'],
  },
  {
    id: "hilfe",
    titel: tr("Hilfe, wenn du sie brauchst"),
    text: tr("{hilfe.zeigen} öffnet die Hilfe – läuft ein Werkzeug, gleich mit seiner Erklärung. Zeigst du auf einen Knopf, sagt ein kleiner Hinweis, was er tut. Diese Tour startest du in der Hilfe jederzeit neu."),
    ziele: ["[data-hilfe-knopf]", '[data-testid="menue-hilfe"]'],
  },
]);

export const TOUR_RAND = 12; // px Abstand der Karte zum Fensterrand
export const TOUR_ABSTAND = 14; // px zwischen hervorgehobenem Element und Karte

// Lage der Karte: rechts neben dem Element, sonst darunter, darüber, links; ohne Element in der Mitte. Immer im Fenster.
export function tourLage(ziel: Rechteck | null, karte: { breite: number; hoehe: number }, fenster: { breite: number; hoehe: number }): { x: number; y: number } {
  const begrenzt = (x: number, y: number) => ({
    x: Math.round(Math.min(Math.max(TOUR_RAND, x), Math.max(TOUR_RAND, fenster.breite - karte.breite - TOUR_RAND))),
    y: Math.round(Math.min(Math.max(TOUR_RAND, y), Math.max(TOUR_RAND, fenster.hoehe - karte.hoehe - TOUR_RAND))),
  });
  if (!ziel) return begrenzt((fenster.breite - karte.breite) / 2, (fenster.hoehe - karte.hoehe) / 2);
  const mitteY = (ziel.top + ziel.bottom) / 2 - karte.hoehe / 2;
  const mitteX = (ziel.left + ziel.right) / 2 - karte.breite / 2;
  const platz = {
    rechts: fenster.breite - ziel.right - TOUR_ABSTAND - TOUR_RAND >= karte.breite,
    unten: fenster.hoehe - ziel.bottom - TOUR_ABSTAND - TOUR_RAND >= karte.hoehe,
    oben: ziel.top - TOUR_ABSTAND - TOUR_RAND >= karte.hoehe,
    links: ziel.left - TOUR_ABSTAND - TOUR_RAND >= karte.breite,
  };
  // Breite, flache Elemente (Kopfleiste, Band) lieber darunter als daneben
  const flach = ziel.right - ziel.left > 2 * (ziel.bottom - ziel.top) && ziel.right - ziel.left > 200;
  if (platz.unten && (flach || !platz.rechts)) return begrenzt(mitteX, ziel.bottom + TOUR_ABSTAND);
  if (platz.rechts) return begrenzt(ziel.right + TOUR_ABSTAND, mitteY);
  if (platz.oben) return begrenzt(mitteX, ziel.top - TOUR_ABSTAND - karte.hoehe);
  if (platz.links) return begrenzt(ziel.left - TOUR_ABSTAND - karte.breite, mitteY);
  return begrenzt((fenster.breite - karte.breite) / 2, (fenster.hoehe - karte.hoehe) / 2);
}
