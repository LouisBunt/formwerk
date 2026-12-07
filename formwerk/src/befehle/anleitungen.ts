// Anleitungen für Einsteiger: bei 16 Werkzeugen die Handgriffe in der Anordnung „Geführt“ – was man anklickt, was man
// tippt, welcher Knopf dann kommt. Eine Quelle für drei Leser: die Hilfe (Werkzeuge → „So geht's in „Geführt““), die
// Mitmach-Übung (sie erkennt über `warten`, wann ein Schritt getan ist) und spätere Video-Skripte.
//
// Hier steht keine eigene Geometrie und kein eigener Name:
//   - Das Beispiel verweist auf ein Beispiel der Skript-Hilfe (befehle/skript.ts) – dort läuft es als Test mit Volumen und
//     Hülle. Die getippten Zahlen der Anleitung müssen genau die Zahl-Antworten dieses Beispiels sein
//     (scripts/anleitungen-test.ts prüft das). Nur `datei.exportieren` hat kein Skript-Beispiel (es öffnet einen
//     Dateidialog): sein Beispiel verweist auf einen benannten Fall in einem Test.
//   - Der Name eines Werkzeugs kommt aus befehle/alltag.ts bzw. dem Katalog; der Text zitiert ihn nur, und der Test
//     prüft, dass er genau so heißt wie auf dem Knopf.
// Die Texte sind Alltagssprache (befehle/woerter.ts): kurze Sätze, ein Schritt je Satz, das Wort auf dem Knopf genau so,
// wie es dort steht. Tasten stehen als {befehl.id} (wie in app/hilfe/inhalt.ts) und folgen so der Belegung.

// Woran die Übung erkennt, dass ein Schritt getan ist – als Daten, damit Hilfe und Video-Skript sie lesen können

import { tr } from "../sprache/sprache.ts";
export type Warten =
  | { art: "laeuft"; befehl: string } // der Befehl läuft
  | { art: "feld"; name: string } // die Karte fragt nach diesem Feld („Breite“, „Höhe“)
  | { art: "schritt"; nummer: number } // die Karte zeigt „Schritt n von …“
  | { art: "fertig"; befehl: string } // der Befehl ist mit einem Schritt im Verlauf fertig
  | { art: "gespeichert" }; // der Export hat ohne Fehler gespeichert

export interface AnleitungsSchritt {
  text: string; // ein Satz, Du-Form, endet mit Punkt; Tasten als {befehl.id}
  zeigt?: readonly string[]; // CSS-Auswahlen – das erste sichtbare Element wird hervorgehoben
  warten?: Warten; // Pflicht bei den Befehlen der Übung
}

export type AnleitungsBeispiel =
  | { text: string; tippen: readonly string[]; skript: number } // Index in SKRIPTE[befehl].beispiele
  | { text: string; tippen: readonly string[]; pruefung: { datei: string; fall: string } }; // nur für Befehle ohne Fern-Weg

export interface Anleitung {
  befehl: string; // Id im Katalog
  wozu: string; // ein Satz: wofür man es braucht
  vorher?: string; // was gewählt sein muss
  schritte: readonly AnleitungsSchritt[];
  beispiel: AnleitungsBeispiel;
}

const OK = ".befehlsleiste .ok";
const WAS_TUN = (id: string) => ['[data-testid="gf-' + id + '"]', '[data-testid="naechster-schritt-knopf"]', '[data-befehl="' + id + '"]'] as const;
const FERTIG = (id: string) => ['[data-testid="fertig-' + id + '"]', '[data-befehl="' + id + '"]'] as const;
const ANSICHT = ['[data-testid="ansicht"]'] as const;
// Ziele der Übungsschritte wie oben, nur ohne den Knopf von „Nächster Schritt“: solange die Übung läuft, zeigt „Geführt“
// diese Karte nicht (app/naechster.ts karteFuer)
const UEBUNG_ZIEL = (ziele: (id: string) => readonly string[], id: string) => ziele(id).filter((s) => s !== '[data-testid="naechster-schritt-knopf"]');

export const ANFAENGER_WERKZEUGE: readonly string[] = Object.freeze([
  "koerper.quader",
  "koerper.zylinder",
  "kurven.rechteck",
  "kurven.kreis",
  "koerper.hochziehen",
  "koerper.loch",
  "transform.verschieben",
  "transform.drehen",
  "transform.skalieren",
  "transform.spiegeln",
  "bearbeiten.versatz",
  "bearbeiten.rundung",
  "bearbeiten.fase",
  "koerper.vereinen",
  "koerper.abziehen",
  "datei.exportieren",
]);

const LISTE: readonly Anleitung[] = [
  {
    befehl: "koerper.quader",
    wozu: tr("Ein Klotz mit genauen Maßen – der Anfang fast jedes Teils."),
    schritte: [
      { text: tr("Klick unter „Fertige Teile“ auf „Quader“."), zeigt: UEBUNG_ZIEL(FERTIG, "koerper.quader"), warten: { art: "laeuft", befehl: "koerper.quader" } },
      { text: tr("Klick auf den Boden – dort kommt die erste Ecke hin."), zeigt: ANSICHT, warten: { art: "feld", name: tr("Breite") } },
      { text: tr("Tipp Breite und Tiefe, zum Beispiel „40 20“, und klick auf „Anwenden“."), zeigt: [OK], warten: { art: "feld", name: tr("Höhe") } },
      { text: tr("Tipp die Höhe, zum Beispiel „15“, und klick auf „Anwenden“ – fertig ist dein Quader."), zeigt: [OK], warten: { art: "fertig", befehl: "koerper.quader" } },
    ],
    beispiel: { text: tr("Quader 40 × 20 × 15 mm"), tippen: ["40 20", "15"], skript: 4 },
  },
  {
    befehl: "koerper.zylinder",
    wozu: tr("Eine runde Säule mit genauen Maßen – zum Beispiel ein Stift oder ein Knopf."),
    schritte: [
      { text: tr("Klick unter „Fertige Teile“ auf „Zylinder“."), zeigt: FERTIG("koerper.zylinder") },
      { text: tr("Klick auf den Boden – dort kommt die Mitte hin."), zeigt: ANSICHT },
      { text: tr("Tipp den Radius, zum Beispiel „5“, und klick auf „Anwenden“."), zeigt: [OK] },
      { text: tr("Tipp die Höhe, zum Beispiel „20“, und klick auf „Anwenden“ – fertig ist dein Zylinder."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Zylinder mit Radius 5 mm und 20 mm Höhe"), tippen: ["5", "20"], skript: 0 },
  },
  {
    befehl: "kurven.rechteck",
    wozu: tr("Ein Rechteck auf den Boden zeichnen – daraus wird später ein Teil."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Rechteck zeichnen“."), zeigt: WAS_TUN("kurven.rechteck") },
      { text: tr("Klick auf den Boden – dort kommt die erste Ecke hin."), zeigt: ANSICHT },
      { text: tr("Tipp Breite und Tiefe, zum Beispiel „40 20“, und klick auf „Anwenden“."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Rechteck 40 × 20 mm auf dem Boden"), tippen: ["40 20"], skript: 0 },
  },
  {
    befehl: "kurven.kreis",
    wozu: tr("Einen Kreis auf den Boden zeichnen – daraus wird später ein runder Körper."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Kreis zeichnen“."), zeigt: WAS_TUN("kurven.kreis") },
      { text: tr("Klick auf den Boden – dort kommt die Mitte hin."), zeigt: ANSICHT },
      { text: tr("Tipp den Radius, zum Beispiel „10“, und klick auf „Anwenden“."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Kreis mit Radius 10 mm auf dem Boden"), tippen: ["10"], skript: 0 },
  },
  {
    befehl: "koerper.hochziehen",
    wozu: tr("Aus einer gezeichneten Fläche ein Teil machen, indem du sie in die Höhe ziehst."),
    vorher: tr("Ein gezeichnetes Rechteck oder ein gezeichneter Kreis ist gewählt – klick darauf."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Fläche hochziehen“."), zeigt: WAS_TUN("koerper.hochziehen") },
      { text: tr("Tipp die Höhe, zum Beispiel „10“, und klick auf „Anwenden“ – aus der Fläche wird ein Teil."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Rechteck 40 × 20 mm zu einem Teil mit 10 mm Höhe hochgezogen"), tippen: ["10"], skript: 0 },
  },
  {
    befehl: "koerper.loch",
    wozu: tr("Ein rundes Loch, das ganz durch das Teil geht – du bestimmst nur den Durchmesser."),
    vorher: tr("Ein Teil ist gewählt – klick es an."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Rundes Loch bohren“."), zeigt: UEBUNG_ZIEL(WAS_TUN, "koerper.loch"), warten: { art: "laeuft", befehl: "koerper.loch" } },
      { text: tr("Klick auf die Fläche, in die das Loch soll – zum Beispiel oben auf den Quader."), zeigt: ANSICHT, warten: { art: "schritt", nummer: 2 } },
      { text: tr("Tipp den Durchmesser, zum Beispiel „6“, und klick auf „Loch bohren“."), zeigt: [OK], warten: { art: "fertig", befehl: "koerper.loch" } },
    ],
    beispiel: { text: tr("Loch mit 6 mm Durchmesser durch einen Quader 40 × 20 × 15 mm"), tippen: ["6"], skript: 0 },
  },
  {
    befehl: "transform.verschieben",
    wozu: tr("Ein Teil an eine andere Stelle schieben – genau um den Abstand, den du tippst."),
    vorher: tr("Ein Teil ist gewählt – klick es an."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Teil verschieben“."), zeigt: WAS_TUN("transform.verschieben") },
      { text: tr("Drück {befehl.achseX} – dann bewegt sich das Teil nur in X-Richtung, nach rechts."), zeigt: [OK] },
      { text: tr("Tipp, wie weit es gehen soll, zum Beispiel „15“, und klick auf „Anwenden“."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Teil um 15 mm in X-Richtung verschoben"), tippen: ["15"], skript: 1 },
  },
  {
    befehl: "transform.drehen",
    wozu: tr("Ein Teil um sich selbst drehen, zum Beispiel um es quer hinzulegen."),
    vorher: tr("Ein Teil ist gewählt – klick es an."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Teil drehen“."), zeigt: WAS_TUN("transform.drehen") },
      { text: tr("Tipp den Winkel in Grad, zum Beispiel „90“ für eine Vierteldrehung."), zeigt: [OK] },
      { text: tr("Klick auf „Anwenden“ – das Teil dreht sich um seine Mitte."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Teil um 90 Grad gedreht"), tippen: ["90"], skript: 0 },
  },
  {
    befehl: "transform.skalieren",
    wozu: tr("Ein Teil gleichmäßig größer oder kleiner machen – alle Maße wachsen im gleichen Verhältnis."),
    vorher: tr("Ein Teil ist gewählt – klick es an."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Größer oder kleiner machen“."), zeigt: WAS_TUN("transform.skalieren") },
      { text: tr("Tipp den Faktor, zum Beispiel „2“ für doppelt so groß – „0,5“ macht es halb so groß."), zeigt: [OK] },
      { text: tr("Klick auf „Anwenden“."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Teil doppelt so groß gemacht"), tippen: ["2"], skript: 0 },
  },
  {
    befehl: "transform.spiegeln",
    wozu: tr("Von einem Teil ein Spiegelbild anlegen, zum Beispiel für die linke und die rechte Seite."),
    vorher: tr("Ein Teil ist gewählt – klick es an."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Spiegelbild anlegen“."), zeigt: WAS_TUN("transform.spiegeln") },
      { text: tr("Klick auf die Seite des Teils, an der das Spiegelbild liegen soll – siehst du sie nicht, dreh die Ansicht mit der mittleren Maustaste."), zeigt: ANSICHT },
      { text: tr("Klick auf „Anwenden“ – das Spiegelbild liegt als Kopie daneben."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Spiegelbild eines Würfels an seiner linken Seite"), tippen: [], skript: 0 },
  },
  {
    befehl: "bearbeiten.versatz",
    wozu: tr("Eine Wand eines Teils nach außen oder innen schieben – das Teil wird dicker oder dünner."),
    vorher: tr("Eine Fläche des Teils ist gewählt – schalte oben links in der Ansicht auf „Flächen“ und klick die Fläche an."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Wand verschieben“."), zeigt: WAS_TUN("bearbeiten.versatz") },
      { text: tr("Tipp, wie weit die Wand gehen soll, zum Beispiel „5“ – eine Zahl unter 0 schiebt sie nach innen."), zeigt: [OK] },
      { text: tr("Klick auf „Anwenden“."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Obere Wand einer Platte um 5 mm nach oben geschoben"), tippen: ["5"], skript: 0 },
  },
  {
    befehl: "bearbeiten.rundung",
    wozu: tr("Eine scharfe Kante weich und rund machen – das fühlt sich besser an und druckt sich sauberer."),
    vorher: tr("Eine Kante des Teils ist gewählt – schalte oben links in der Ansicht auf „Kanten“ und klick die Kante an."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Kanten weicher machen“."), zeigt: WAS_TUN("bearbeiten.rundung") },
      { text: tr("Tipp, wie rund die Kante werden soll, zum Beispiel „2“."), zeigt: [OK] },
      { text: tr("Klick auf „Anwenden“."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Obere Vorderkante einer Platte mit Radius 2 mm gerundet"), tippen: ["2"], skript: 0 },
  },
  {
    befehl: "bearbeiten.fase",
    wozu: tr("Eine scharfe Kante schräg abschneiden – so wird sie glatt, ohne rund zu sein."),
    vorher: tr("Eine Kante des Teils ist gewählt – schalte oben links in der Ansicht auf „Kanten“ und klick die Kante an."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Kanten anschrägen“."), zeigt: WAS_TUN("bearbeiten.fase") },
      { text: tr("Tipp, wie breit die Schräge werden soll, zum Beispiel „1,5“."), zeigt: [OK] },
      { text: tr("Klick auf „Anwenden“."), zeigt: [OK] },
    ],
    beispiel: { text: tr("Obere Vorderkante einer Platte 1,5 mm breit angeschrägt"), tippen: ["1,5"], skript: 0 },
  },
  {
    befehl: "koerper.vereinen",
    wozu: tr("Zwei Teile zu einem machen, damit sie fest zusammengehören."),
    vorher: tr("Zwei Teile sind gewählt – klick das erste an, halte ⇧ gedrückt und klick das zweite an."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Teile verbinden“."), zeigt: WAS_TUN("koerper.vereinen") },
      { text: tr("Schau in die Liste „Deine Teile“ – aus den zwei Teilen ist eines geworden."), zeigt: ['[data-testid="outliner"]'] },
    ],
    beispiel: { text: tr("Zwei Würfel, die sich überlappen, zu einem Teil verbunden"), tippen: [], skript: 0 },
  },
  {
    befehl: "koerper.abziehen",
    wozu: tr("Aus einem Teil die Form eines anderen herausschneiden, zum Beispiel für eine Aussparung."),
    vorher: tr("Zwei Teile, die sich überlappen, sind gewählt – klick zuerst das Teil an, von dem etwas abgezogen wird, halte ⇧ gedrückt und klick dann das Teil an, das weg soll."),
    schritte: [
      { text: tr("Klick unter „Was möchtest du tun?“ auf „Ein Teil vom anderen abziehen“."), zeigt: WAS_TUN("koerper.abziehen") },
      { text: tr("Schau in die Liste „Deine Teile“ – das zweite Teil ist weg, seine Form fehlt jetzt im ersten."), zeigt: ['[data-testid="outliner"]'] },
    ],
    beispiel: { text: tr("Von einem Würfel das Stück abgezogen, das ein zweiter Würfel überdeckt"), tippen: [], skript: 0 },
  },
  {
    befehl: "datei.exportieren",
    wozu: tr("Dein Teil als Datei speichern, die jeder Slicer öffnet."),
    schritte: [
      { text: tr("Klick rechts unten auf „Für den Slicer speichern“."), zeigt: ['[data-testid="export-knopf"]'], warten: { art: "laeuft", befehl: "datei.exportieren" } },
      { text: tr("Klick in der Karte noch einmal auf „Für den Slicer speichern“ und wähl, wo die Datei hin soll."), zeigt: [OK], warten: { art: "gespeichert" } },
    ],
    beispiel: { text: tr("Dein Teil als 3MF-Datei für den Slicer"), tippen: [], pruefung: { datei: "scripts/export-slicer-test.ts", fall: tr("Slicer-Lauf: Karte mit OK") } },
  },
];

export const ANLEITUNGEN: readonly Anleitung[] = Object.freeze(LISTE);

const NACH_ID = new Map(LISTE.map((a) => [a.befehl, a]));
export const anleitungFuer = (id: string): Anleitung | undefined => NACH_ID.get(id);

// Zahlen, die ein Skript-Beispiel tippt: Antworten, die mit Ziffer, Minus oder Komma beginnen („40 20“, "-3", "1,5", 6) –
// ohne Punkte („@…“ und Punkt-Objekte), ohne „name=wert“, ohne „fertig“ und ohne Achsen-/Optionstasten („x“, „b“)
export function zahlAntworten(antworten: readonly unknown[]): string[] {
  return antworten
    .filter((a): a is string | number => typeof a === "string" || typeof a === "number") // Punkt-Objekte sind keine Zahlen
    .map((a) => String(a).trim())
    .filter((a) => /^[-\d,]/.test(a) && !a.includes("@") && !a.includes("="));
}
