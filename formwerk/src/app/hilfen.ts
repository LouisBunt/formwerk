// Hilfsgeometrie der laufenden Befehle (Gummiband, Vorschau-Umrisse, Achsen) und die Konstruktionsebene.
// Die Ansicht zeichnet diese Signals; Befehle setzen sie und räumen sie über amEnde wieder ab.
//
// G4 (Plan „Ideen 1–10“ §2.1, Paket W2-6): mehrere Vorschaukörper mit eigener Matrix und eigenem Stil
// (`vorschauListe`) und mehrere ausgeblendete Originale (`vorschauErsetztListe`). Der alte Einzelweg
// (vorschauKoerper/vorschauMatrix/vorschauErsetzt) bleibt gültig und wird zusätzlich gezeichnet. Die Handles der
// Liste gehören dem Befehl (k.belegen) – die Liste hält keine, nach dem Befehlsende räumt der Kern sie ab.
//
// Greifen (Gr3/Gr4, greifen-synthese §4): Ziehen und Verschieben zeigen nur Matrizen (kein Kern je Mausbewegung).
// `vorschauBewegung` bewegt Objekte RELATIV zu ihrer angezeigten Lage (Szenenstand bzw. ausstehende Übernahme) –
// so läuft ein zweiter Zug auf einer Kurve, deren erster noch einbackt, ohne Sprung weiter.

import { signal } from "@preact/signals";
import type { Ebene, Handle, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import type { LinealStand } from "./ansicht/lineal.ts";

export const BETT: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
export const konstruktionsEbene = signal<Ebene>(BETT);

export const hilfslinien = signal<Vec3[][]>([]); // Polylinien
// F9 Armierung (geteilt mit Zerleger und Bohrung): farbige Polylinien, Farbe als Rolle → Token der Ansicht
// (farben.ts): fuge = achseY (grün), laengsfuge = achseZ (blau), fehler = fehler (rot), hinweis = rasterGrob (grau)
export type HilfsFarbe = "fuge" | "laengsfuge" | "fehler" | "hinweis";
export interface HilfsLinie {
  punkte: Vec3[];
  farbe: HilfsFarbe;
}
export const hilfslinienFarbig = signal<readonly HilfsLinie[]>([]);
export const hilfspunkte = signal<readonly Vec3[]>([]); // Hilfspunkte (Weltpunkte, z. B. Scharnier-Anschlag); dazu der Punkt der Meldung
export const vorschauKoerper = signal<Handle | null>(null); // Kern-Handle einer Vorschau (wird tesselliert)
export const vorschauMatrix = signal<Matrix4 | null>(null); // Platzierung der Vorschau (null = Weltkoordinaten)
export const vorschauErsetzt = signal<string | null>(null); // Objekt, das die Vorschau gerade ersetzt (ausblenden)

// ── G4: Vorschau-Liste ─────────────────────────────────────────────────────────────────────────────────
// Stil = Hilfsfarbe aus den Ansicht-Tokens (farben.ts): „vorschau“ und „kopie“ in der Vorschaufarbe, „ziel“,
// „werkzeug“ und „beruehrung“ in ihren Token-Farben (--ansicht-ziel, --ansicht-werkzeug, --ansicht-beruehrung)
export type VorschauStil = "vorschau" | "kopie" | "ziel" | "werkzeug" | "beruehrung";
export interface VorschauEintrag {
  handle: Handle;
  matrix?: Matrix4 | null; // Platzierung (fehlt/null = Weltkoordinaten)
  stil?: VorschauStil; // fehlt = „vorschau“
}
export const vorschauListe = signal<readonly VorschauEintrag[]>([]);
export const vorschauErsetztListe = signal<readonly string[]>([]); // Originale, die die Vorschau ersetzt (ausblenden)

// ── Greifen: Anzeige während Ziehen/Verschieben ───────────────────────────────────────────────────────
// Relative Bewegung: diese Objekte werden mit `matrix · angezeigte Lage` gezeigt (links multipliziert)
export const vorschauBewegung = signal<{ ids: readonly string[]; matrix: Matrix4 } | null>(null);
// Absolute Anzeige-Lagen (Objekt → Matrix), gehen vor der relativen Bewegung (z. B. Drehen/Skalieren, Gr9)
export const vorschauPlatzierungen = signal<ReadonlyMap<string, Matrix4> | null>(null);
// Ausstehende Übernahmen (Kurven backen nach dem Loslassen noch ein): Anzeige-Lage, solange das Objekt noch mit
// diesem Handle gezeichnet ist – das eingebackene Ergebnis liegt dann schon selbst dort
export const ausstehendeLagen = signal<ReadonlyMap<string, { handle: Handle; matrix: Matrix4 }>>(new Map());
// Ein ungewählter Körper wird gezogen: er wirkt schon gewählt, übernommen wird die Auswahl im selben Schritt
export const vorschauAuswahl = signal<readonly string[] | null>(null);
// Wo die Maus zuletzt war (Weltpunkt, Objekt darunter) – G nimmt ihn als Basis bzw. den Körper ohne Auswahl
export const mausPunkt = signal<Vec3 | null>(null);
export const mausObjekt = signal<string | null>(null);
// Zahl am Cursor beim Ziehen („X +12,4 mm  · fein“); `getippt`: der Wert kommt aus den Feldern, nicht der Maus
export const zugAnzeige = signal<{ text: string; fein: boolean; frei: boolean; getippt: boolean } | null>(null);
// Drehen (F11 A3): Sektor in der Achsfarbe – Bogen, Schenkel und Teilstriche als Strecken (je zwei Punkte)
export const drehSektor = signal<{ achse: "x" | "y" | "z"; strecken: readonly Vec3[] } | null>(null);
// Blickrichtung der Ansicht (von der Mitte zur Kamera, Einheitsvektor) – setzt die Bindung; ohne Ansicht (Tests,
// Fern) null, dann gilt die waagrechte Zugebene
export let blickRichtung: () => Vec3 | null = () => null;
export function blickRichtungSetzen(f: (() => Vec3 | null) | null) {
  blickRichtung = f ?? (() => null);
}
// Welt → Fensterkoordinaten der Ansicht (Drehen: Bildwinkel um den projizierten Drehpunkt, Skalieren: Abstand im
// Bild, F11 A3) – setzt die Bindung; ohne Ansicht null
export let bildPunkt: (p: Vec3) => { x: number; y: number } | null = () => null;
export function bildPunktSetzen(f: ((p: Vec3) => { x: number; y: number } | null) | null) {
  bildPunkt = f ?? (() => null);
}

// Tiefster Punkt (Welt-z) von Objekten nach einer zusätzlichen Bewegung m, aus ihren Anzeige-Netzen (Drehen um X/Y
// hält die Auswahl schon in der Vorschau auf dem Boden, F11 A3) – setzt die Bindung; ohne Ansicht null
export let anzeigeMinZ: (ids: readonly string[], m: Matrix4) => number | null = () => null;
export function anzeigeMinZSetzen(f: ((ids: readonly string[], m: Matrix4) => number | null) | null) {
  anzeigeMinZ = f ?? (() => null);
}

// Greifpunkt für G (F11 A1 „Fangen beim Ziehen und bei G“): ein eigener Fangpunkt der Stufe 1 der Objekte unter dem
// Zeiger wird die Basis – setzt die Bindung (fang.ts greifpunkt); ohne Ansicht keiner
export let greifpunktFangen: (ids: readonly string[]) => Vec3 | null = () => null;
export function greifpunktFangenSetzen(f: ((ids: readonly string[]) => Vec3 | null) | null) {
  greifpunktFangen = f ?? (() => null);
}

// ── F13 A1: Lineal und Raster (die Ansicht setzt sie nur bei Änderung) ─────────────────────────────────────────
export const lineal = signal<LinealStand | null>(null); // Marken je Lineal (Lineal.tsx)
export const kameraTakt = signal(0); // F13 A5: zählt Kamera-/Größenänderungen der Ansicht (Maß-Etiketten)
export const rasterSchritt = signal(10); // feinste Rasterstufe am Ziel in mm (Statusleiste „Raster 1 cm“)
