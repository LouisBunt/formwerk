// Bild-Relief (BR v1, Paket W2-8 – Plan §9 „21.10. Bild-Relief vorgezogen“): gemeinsame Typen, Vorgaben, der
// Katalog-Eintrag und der Stand der Vorschau. Leicht gehalten, damit Katalog und Vorschau-Komponente ihn laden können,
// ohne den Befehl (und dessen Abhängigkeiten) mitzuziehen.
//
// Physik (Recherche 21.10.2026 über GPT mit Websuche: hueforge.wiki „Common Terms“ und FAQ, Polymaker-Wiki
// „HueForge painting“, Snapmaker-Blog, Prusa-Hilfe „Insert pause or custom G-code at layer“):
// - Ein HueForge-Bild wird von vorn beleuchtet betrachtet. Unten liegt das DUNKLE Filament als Basis, nach EINEM
//   Wechsel kommt das HELLE darüber. Wo das helle dünn ist, scheint die dunkle Basis durch (dunkelgrau); mit wachsender
//   Dicke wird es heller bis weiß – der Grauton entsteht allein über die Dicke des hellen Filaments:
//   Höhe = Basis + Relief · Helligkeit (linear; der Slicer druckt sie in Schichten).
// - Grund für die Reihenfolge ist die Transmission Distance (TD, HueForge-Kennwert in mm: ab dieser Dicke deckt ein
//   Filament): Weiß ist durchscheinend (TD typisch 2–8, HueForge empfiehlt Weiß mit TD 4–5), Schwarz deckt fast sofort
//   (TD 0,1–0,6). Hell oben lässt viele Schichten für Graustufen; Schwarz oben deckte nach 1–3 Schichten. Darum ist
//   „dunkel unten“ der Standard und „hell unten“ nur eine Option (dann: Höhe = Basis + Relief · (1 − Helligkeit)).
// - Typische Werte: dunkle Basis ≈ 0,5 mm, Gesamthöhe 2–3 mm, Breite 100–200 mm. Die Graustufen zählen in Schichten
//   (0,2 mm Schicht, 2 mm Relief ≈ 10 Stufen; HueForge druckt dafür oft 0,08 mm – feinere Schichten geben mehr Stufen).
// - Lithophan (einfarbig, Gegenlicht): dunkel = dick, Mindestdicke ≈ 0,8 mm, Maximum 3–3,2 mm.
// - Der Wechsel (F13, druckerfrei): Formwerk nennt die Wechselhöhe wie eingegeben („Farbwechsel bei Z 0,6 mm – im
//   Slicer setzen“); den Filamentwechsel setzt Louis im Slicer auf die Schicht, die darüber beginnt – bis dahin
//   dunkel, ab dort hell. Die Vorschau rechnet stufenlos (ohne Schichtraster).

import { signal } from "@preact/signals";
import type { Befehl } from "../befehle/register.ts";

export const RELIEF_ID = "relief.bild";

export type ReliefModus = "sw" | "lithophan";
export type Reihenfolge = "dunkel-unten" | "hell-unten";
export type TestbildId = "graukeil" | "verlauf" | "schachbrett";
export const TESTBILDER: readonly TestbildId[] = ["graukeil", "verlauf", "schachbrett"];

// Was der Dateidialog anbietet und ein Pfad haben darf (electron/main.cjs prüft dieselben Endungen)
export const BILD_ENDUNGEN: readonly string[] = [".png", ".jpg", ".jpeg", ".webp"];

// Ein Bild in Graustufen: 0 = schwarz … 1 = weiß, zeilenweise von oben links (Zeile 0 = oberer Bildrand)
export interface Graubild {
  breite: number; // Pixel
  hoehe: number;
  grau: Float32Array;
  name: string; // Dateiname bzw. „Testbild Graukeil“
  pfad?: string; // echter Pfad (Desktop); fehlt bei Testbildern und im Browser
  quelle: { breite: number; hoehe: number }; // Originalgröße (vor dem Verkleinern beim Laden)
}

export interface ReliefParameter {
  modus: ReliefModus;
  reihenfolge: Reihenfolge; // nur Schwarz-Weiß
  breite: number; // mm, Bildbreite ohne Rahmen (Seitenverhältnis fest)
  basis: number; // mm: Basis (sw) bzw. Mindestdicke (Lithophan)
  relief: number; // mm über der Basis bei vollem Ton
  wechsel: number | null; // Wechselhöhe in mm; null = folgt der Basis
  helligkeit: number; // −1 … 1, addiert
  kontrast: number; // 0 … 4, um die Mitte 0,5
  gamma: number; // 0,2 … 5: t^(1/γ), > 1 hellt die Mitten auf
  invertieren: boolean;
  glaetten: number; // mm (σ des Gauß-Filters), 0 = aus
  pxProMm: number; // gewünschte Auflösung
  budget: number; // höchstens so viele Dreiecke (die Auflösung sinkt, wenn nötig)
  rahmen: boolean;
  rahmenBreite: number; // mm (auf ganze Pixel gerundet)
  rahmenHoehe: number | null; // mm; null = volle Höhe (Basis + Relief)
  tdHell: number; // mm, nur Vorschau: TD des hellen Filaments
  tdDunkel: number; // mm, nur Vorschau: TD des dunklen Filaments
}

export type VarianteId = "sw-dunkel-unten" | "sw-hell-unten" | "lithophan";
export const varianteVon = (p: Pick<ReliefParameter, "modus" | "reihenfolge">): VarianteId => (p.modus === "lithophan" ? "lithophan" : p.reihenfolge === "hell-unten" ? "sw-hell-unten" : "sw-dunkel-unten");

// Was je Variante eigene Werte hat (beim Umschalten bleiben die der anderen erhalten)
export interface VarianteWerte {
  basis: number;
  relief: number;
  rahmen: boolean;
}
export const VARIANTEN: Readonly<Record<VarianteId, Readonly<VarianteWerte>>> = Object.freeze({
  // dunkle Basis 0,6 (≈ 3 Schichten), helles Relief 2 mm → Gesamthöhe 2,6 mm (typisch 2–3)
  "sw-dunkel-unten": Object.freeze({ basis: 0.6, relief: 2, rahmen: false }),
  // Schwarz oben deckt nach ≈ TD 0,5 – mehr Relief brächte keine Stufen
  "sw-hell-unten": Object.freeze({ basis: 0.6, relief: 0.8, rahmen: false }),
  // Lithophan 0,8 … 3,2 mm, Rahmen für die Steifigkeit
  lithophan: Object.freeze({ basis: 0.8, relief: 2.4, rahmen: true }),
});

export const VORGABE: Readonly<ReliefParameter> = Object.freeze({
  modus: "sw",
  reihenfolge: "dunkel-unten",
  breite: 100,
  ...VARIANTEN["sw-dunkel-unten"],
  wechsel: null,
  helligkeit: 0,
  kontrast: 1,
  gamma: 1,
  invertieren: false,
  glaetten: 0,
  pxProMm: 5,
  budget: 1_000_000,
  rahmenBreite: 3,
  rahmenHoehe: null,
  tdHell: 2,
  tdDunkel: 0.5,
});

// Grenzen der Felder (Panel, Fern-Prüfung des Rahmens, Laden gemerkter Werte)
export type ZahlFeld = "breite" | "basis" | "relief" | "wechsel" | "helligkeit" | "kontrast" | "gamma" | "glaetten" | "pxProMm" | "budget" | "rahmenBreite" | "rahmenHoehe" | "tdHell" | "tdDunkel";
export const GRENZEN: Readonly<Record<ZahlFeld, readonly [number, number]>> = Object.freeze({
  breite: [5, 1000],
  basis: [0.2, 20],
  relief: [0.1, 30],
  wechsel: [0, 50], // 0 = folgt der Basis
  helligkeit: [-1, 1],
  kontrast: [0, 4],
  gamma: [0.2, 5],
  glaetten: [0, 2],
  pxProMm: [1, 20],
  budget: [10_000, 5_000_000],
  rahmenBreite: [0.2, 50],
  rahmenHoehe: [0, 50], // 0 = volle Höhe
  tdHell: [0.05, 20],
  tdDunkel: [0.05, 20],
});

// Höchstens so viele Dreiecke rechnet die Vorschau (die Datei bekommt das volle Budget)
export const VORSCHAU_BUDGET = 160_000;

// Katalog-Eintrag (Befehls-Register): frisches Objekt je Aufruf – das Register hängt die Ausführung daran
export const reliefEintrag = (): Befehl => ({
  id: RELIEF_ID,
  name: "Bild-Relief",
  gruppe: "erzeuger",
  typ: "baustein",
  kategorie: "vorlagen",
  symbol: "◩",
  suchbegriffe: ["hueforge", "relief", "bild", "foto", "lithophan", "lithophane", "schwarz weiß", "schwarz weiss", "graustufen", "heightmap", "photo", "image"],
  beschreibung: "Bild als Höhenrelief: Schwarz-Weiß mit einem Farbwechsel (HueForge-artig) oder Lithophan – 3MF und STL, Wechselhöhe als Hinweis",
});

// ── Vorschau ───────────────────────────────────────────────────────────────────────────────────────────────
// Der Befehl setzt den Stand bei jeder Änderung (nr zählt hoch), die Komponente rechnet nach Regler-Ruhe neu.
// null = kein Relief-Befehl offen (die Vorschau verschwindet).
export interface VorschauStand {
  bild: Graubild;
  parameter: ReliefParameter;
  nr: number;
}
export const reliefVorschau = signal<VorschauStand | null>(null);
