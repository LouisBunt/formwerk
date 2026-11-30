// „Nächster Schritt“ in „Geführt“ ohne Fehler: ein Vorschlag je Lage der Szene. Die Regeln stehen in dieser Reihenfolge
// (die erste passende gilt). Rein bis auf zwei Signale: die Lage kommt als Wert herein, `exportiertBei` merkt sich den
// letzten Export. Die Oberfläche (app/ui/Gefuehrt.tsx) reicht die echten Werte hinein; was die Karte zeigt (Hinweis,
// Vorschlag oder während der Übung nichts), sagt karteFuer.
import { effect, signal } from "@preact/signals";
import type { AuswahlLage } from "../befehle/kontext.ts";
import { istInlay, istPlatzhalter, TEIL_ARTEN } from "../daten/exporteinheiten.ts";
import { tr } from "../sprache/sprache.ts";

export interface Knopf {
  name: string; // Beschriftung, z. B. „Quader“
  befehl: string; // Befehls-Id, die der Knopf startet
  parameter?: unknown; // Parameter des Befehls (der Export nimmt { slicer: true })
}

export interface Vorschlag {
  id: string; // stabil je Regel
  titel: string;
  text: string;
  knopf?: Knopf; // ohne Knopf zeigt der Vorschlag nur den nächsten Handgriff
}

export interface Lage {
  teile: number; // sichtbare Teile (Körper und STL-Teile); ausgeblendete, Zeichnungen und Hilfsebenen zählen nicht
  zeichnungen: number; // sichtbare Zeichnungen (Skizzen, Kurven, Flächen), aus denen sich noch ein Teil hochziehen lässt
  vorhanden: number; // alle Teile (Körper und STL-Teile) in der Szene, auch ausgeblendete – Zeichnungen und Hilfsebenen zählen nicht
  druckbar: number; // davon Körper und Netzkörper, die ein Export mitnähme (mit „Im Export“, ohne Inlays und Platzhalter)
  stand: number; // Stand der Szene (szenenStand): wächst mit jeder Änderung, bleibt bei bloßem Wählen gleich
  ebeneFlaeche?: boolean; // hat das gewählte Teil mindestens eine ebene Fläche? fehlt: noch nicht bekannt
  // Schließt eine der sichtbaren Zeichnungen eine Fläche ein, die sich hochziehen lässt? Fehlt: noch nicht bekannt. Die
  // Oberfläche nimmt dafür die gezeichneten Flächen, die die App ohnehin je Änderung der Zeichnungen bestimmt (app/regionen.ts,
  // geschlossenFuer) – genau die, aus denen „Fläche hochziehen“ wählt; eine Linie oder ein offener Linienzug ergibt keine.
  geschlossen?: boolean;
  gewaehlt: AuswahlLage["lage"]; // was gerade gewählt ist („leer“ = nichts)
  zuletzt: readonly string[]; // zuletzt ausgeführte Befehle, neueste zuerst
  laeuft: boolean; // ein Befehl läuft gerade
  uebung: boolean; // die Mitmach-Übung läuft (app/hilfe/uebung.ts, bis „Übung beenden“ bzw. „Fertig“): dann führt sie allein
  gebaut: (id: string) => boolean; // gibt es den Befehl in dieser Anwendung?
}

export const EXPORT = "datei.exportieren";
const HOCHZIEHEN = "koerper.hochziehen";
const RECHTECK = "kurven.rechteck";
const KOERPER_NEU = ["koerper.quader", "koerper.zylinder", HOCHZIEHEN];
// Was sich hochziehen lässt, aber selbst noch kein Teil ist (Hilfsebenen gehören nicht dazu)
const ZEICHNUNG_ARTEN: readonly string[] = ["skizze", "kurve", "flaeche"];
const LOCH_UND_AENDERUNG = ["koerper.loch", "koerper.bohrung", "bearbeiten.rundung", "bearbeiten.fase"];

// Stand der Szene (szenenStand), die zuletzt wirklich exportiert wurde; null = noch keiner
export const exportiertBei = signal<number | null>(null);
// Vorschlag, den der Nutzer mit „Nicht jetzt“ weggeklickt hat (Schlüssel aus vorschlagSchluessel)
export const weggeklickt = signal<string | null>(null);

// Stand einer Szene: jede Szene bekommt beim ersten Ansehen eine neue, größere Nummer und behält sie. Jede Änderung
// erzeugt eine neue Szene (szene/szene.ts), Rückgängig und Wiederholen stellen die alte Szene selbst wieder her – nach
// Rückgängig auf den gespeicherten Stand kommt also wieder genau dessen Nummer heraus. Wählen ändert die Szene nicht.
// (Der Zähler `stand` aus app/zustand.ts wüchse auch bei Rückgängig und beim Wählen und taugt dafür nicht.)
const staende = new WeakMap<object, number>();
let naechsterStand = 0;
export function szenenStand(szene: object): number {
  let n = staende.get(szene);
  if (n === undefined) staende.set(szene, (n = ++naechsterStand));
  return n;
}

// Zählt, was da ist (`vorhanden`: nur Teile, also Körper und STL-Teile – eine Zeichnung oder Hilfsebene ist kein Teil),
// davon, was zu sehen ist (`sichtbar`, ebenfalls nur Teile), die sichtbaren Zeichnungen (`zeichnungen`) und davon, was ein
// Export mitnähme (`exportierbar`) – nur aus den Objekten, ohne Kern
export function sichtbareTeile(objekte: Iterable<{ art: string; sichtbar: boolean; druckbar?: boolean; erzeuger?: { art: string } }>): { vorhanden: number; sichtbar: number; zeichnungen: number; exportierbar: number } {
  let vorhanden = 0, sichtbar = 0, zeichnungen = 0, exportierbar = 0;
  for (const o of objekte) {
    const teil = TEIL_ARTEN.includes(o.art);
    if (teil) vorhanden++;
    if (!o.sichtbar) continue;
    if (ZEICHNUNG_ARTEN.includes(o.art)) zeichnungen++;
    if (!teil) continue;
    sichtbar++;
    if (o.druckbar !== false && !istInlay(o) && !istPlatzhalter(o)) exportierbar++;
  }
  return { vorhanden, sichtbar, zeichnungen, exportierbar };
}

// `geschlossen` für die Lage aus der Zahl der gezeichneten Flächen (app/regionen.ts; null = werden gerade bestimmt). Die App
// bestimmt sie nach jeder Änderung neu, auch nach bloßem Wählen; solange die sichtbaren Zeichnungen dabei dieselben Objekte
// sind, gilt das letzte Ergebnis weiter – sonst blinkte die Karte bei jedem Klick. Haben sich die Zeichnungen geändert,
// ist es unbekannt, bis das neue Ergebnis da ist. Ein Merker je Karte.
export type GeschlossenMerker = (objekte: Iterable<{ art: string; sichtbar: boolean }>, flaechen: number | null) => boolean | undefined;
export function geschlossenMerken(): GeschlossenMerker {
  let letzte: { zeichnungen: readonly object[]; geschlossen: boolean } | null = null;
  return (objekte, flaechen) => {
    const zeichnungen = [...objekte].filter((o) => o.sichtbar && ZEICHNUNG_ARTEN.includes(o.art));
    if (flaechen !== null) return (letzte = { zeichnungen, geschlossen: flaechen > 0 }).geschlossen;
    const gleich = letzte !== null && letzte.zeichnungen.length === zeichnungen.length && letzte.zeichnungen.every((o, i) => o === zeichnungen[i]);
    return gleich ? letzte!.geschlossen : undefined;
  };
}

// Die gezeichneten Flächen, wie die App sie je Änderung der Zeichnungen bestimmt (app/regionen.ts: regionenRechnen und
// regionen). Solange `rechnet` gilt, steht in `flaechen` noch das Ergebnis von vorher.
export interface GezeichneteFlaechen {
  readonly rechnet: { readonly value: boolean };
  readonly flaechen: { readonly value: readonly unknown[] };
}

/**
 * `geschlossen` für die Lage. Gefragt wird nur, solange Zeichnungen, aber kein Teil zu sehen sind – sonst undefined, ohne
 * die Flächen zu lesen (die Karte hört dann nicht auf sie). Werden die Flächen gerade neu bestimmt, ist ihre alte Zahl
 * kein neues Ergebnis: der Merker gibt bei denselben Zeichnungen das letzte, sonst undefined – also keine Karte statt kurz
 * der falschen („Zeichnung hochziehen“ nach dem Löschen des Rechtecks, „noch offen“ nach dem Schließen der Linie).
 */
export function geschlossenFuer(merker: GeschlossenMerker, objekte: Iterable<{ art: string; sichtbar: boolean }>, sichtbar: { teile: number; zeichnungen: number }, g: GezeichneteFlaechen): boolean | undefined {
  if (sichtbar.teile !== 0 || sichtbar.zeichnungen === 0) return undefined;
  return merker(objekte, g.rechnet.value ? null : g.flaechen.value.length);
}

// Tabelle „Nächster Schritt“: Lage → Vorschlag. Läuft ein Befehl oder die Übung, gibt es keinen Vorschlag.
export function naechsterVorschlag(l: Lage): Vorschlag | null {
  if (l.laeuft || l.uebung) return null;
  const letzter = l.zuletzt[0];
  // Es gibt Teile, aber keines ist zu sehen: nichts vorschlagen (ein ausgeblendetes Teil ist kein leerer Anfang)
  if (l.teile === 0 && l.vorhanden > 0) return null;
  // Eine Zeichnung allein ist noch kein Teil: der nächste Handgriff ist, sie hochzuziehen – nicht, von vorn anzufangen.
  // Hochziehen geht nur mit einer geschlossenen Form; ist keine da, sagt der Vorschlag, was fehlt. Solange das noch nicht
  // feststeht, kommt keine Karte (sonst stünde kurz die falsche da).
  if (l.teile === 0 && l.zeichnungen > 0 && l.gebaut(HOCHZIEHEN)) {
    if (l.geschlossen === undefined) return null;
    if (l.geschlossen)
      return { id: "hochziehen", titel: tr("Zeichnung hochziehen"), text: tr("Zieh die gezeichnete Fläche in die Höhe – so wird aus ihr ein Teil."), knopf: { name: tr("Fläche hochziehen"), befehl: HOCHZIEHEN } };
    return { id: "offen", titel: tr("Zeichnung noch offen"), text: tr("Hochziehen lässt sich nur eine geschlossene Form: Verbinde das Ende mit dem Anfang oder zeichne ein Rechteck."), ...(l.gebaut(RECHTECK) && { knopf: { name: tr("Rechteck zeichnen"), befehl: RECHTECK } }) };
  }
  if (l.teile === 0)
    return { id: "erstes", titel: tr("Dein erstes Teil"), text: tr("Fang mit einem Quader an – Maße kannst du gleich tippen."), knopf: { name: tr("Quader"), befehl: "koerper.quader" } };
  if (letzter !== undefined && KOERPER_NEU.includes(letzter) && l.gewaehlt === "koerper" && l.ebeneFlaeche !== false && l.gebaut("koerper.loch"))
    return { id: "loch", titel: tr("Ein Loch hinein?"), text: tr("Klick auf „Rundes Loch bohren“ und dann auf die Fläche."), knopf: { name: tr("Rundes Loch bohren"), befehl: "koerper.loch" } };
  if (letzter !== undefined && LOCH_UND_AENDERUNG.includes(letzter) && l.druckbar > 0 && exportiertBei.value !== l.stand)
    return { id: "export", titel: tr("Fertig zum Drucken?"), text: tr("Speichere dein Teil als Datei für den Slicer."), knopf: { name: tr("Für den Slicer speichern"), befehl: EXPORT, parameter: { slicer: true } } };
  if (l.gewaehlt === "leer") return { id: "teil-anklicken", titel: tr("Teil anklicken"), text: tr("Klick ein Teil an – dann siehst du, was du damit machen kannst.") };
  return null;
}

// Was die Karte zeigt: ein Hinweis mit Knopf (app/hinweise.ts naechsterSchritt) geht vor, sonst der Vorschlag der Tabelle.
// Solange die Übung läuft, führt sie allein und die Karte bleibt leer – auch dort, wo sie dasselbe sagen würde: so kann sie
// ihr nie widersprechen (baut der Anfänger statt des Quaders einen Zylinder, schlüge die Tabelle schon das Loch vor, während
// die Übung noch beim Quader ist). Ein Hinweis steht währenddessen weiter unter „Hinweise“ und am Modell.
export function karteFuer<H>(hinweis: H | null, l: Lage): { hinweis: H | null; vorschlag: Vorschlag | null } {
  if (l.uebung) return { hinweis: null, vorschlag: null };
  return hinweis ? { hinweis, vorschlag: null } : { hinweis: null, vorschlag: naechsterVorschlag(l) };
}

// Schlüssel eines Vorschlags: bleibt bei gleicher Lage gleich und ändert sich mit dem Stand der Szene – auch dann, wenn
// derselbe Befehl noch einmal lief. „Nicht jetzt“ merkt sich diesen Schlüssel, bis sich die Szene ändert.
export function vorschlagSchluessel(v: Vorschlag, l: Lage): string {
  return `${v.id}|${l.stand}`;
}

// Hält `exportiertBei` aktuell: meldet der Export, dass er wirklich geschrieben hat (`geschrieben` = die exportierte
// Szene, export/befehl.ts), gilt genau diese Szene als exportiert. Abbruch und Fehler melden nichts. Gibt das Abmelden zurück.
export function exportBeobachten(geschrieben: { readonly value: object | null }): () => void {
  return effect(() => {
    const szene = geschrieben.value;
    if (szene) exportiertBei.value = szenenStand(szene);
  });
}
