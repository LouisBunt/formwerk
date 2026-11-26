// Erzeuger-Rahmen – die Verträge (Schnittstelle und Persistenzvertrag).
// Ein Erzeuger-Paket schreibt nur Plan, Bau und Fragen (ErzeugerDef); Vorbelegung, Vorschau („neueste gewinnt“),
// Teil-Cache, Übernehmen als EIN Schritt, Bearbeiten, Satz/Paar/Serie und die Eigentumsregel
// macht der gemeinsame Ablauf (ablauf.ts). Strip-only TS: nur Typen. Seit 0.8.6 ohne Druckerprofil: Spiele und
// Zugaben sind Parameter mit Startwert (daten/startwerte.ts).

import type { z } from "zod";
import type { Feld, InfoZeile, Kontext, WahlGruppe } from "../befehle/rahmen.ts";
import type { MigrationsKontext } from "../daten/migration.ts";
import type { ParamWert } from "../daten/schema.ts";
import type { Handle, KernV2, Matrix4, Tag, Vec3 } from "../kern2/protokoll.ts";
import type { TeilCache } from "../werkzeuge/werkzeugbau.ts";

// Parametersatz wie im Projekt (schema.ts Erzeuger.parameter): Zahl, Text (Listen als JSON-Text, param.ts), Schalter,
// Punkt. Ein Erzeuger-Schema beschreibt ihn vollständig.
export type Parameter = Record<string, ParamWert>;

// Plan: rein, ohne Kern. Scheitert er, nennt er das Feld (Parameter), an dem es liegt (Fern: befehl_fehler {feld}).
// `werte` (nur von ablauf.ts planen): die angeglichenen Parameter, für die der Plan gilt (ErzeugerDef.normalisieren) –
// der Aufrufer arbeitet mit ihnen weiter.
export type PlanErgebnis<Plan> = { ok: true; plan: Plan; info?: InfoZeile[]; hinweise?: string[]; werte?: Parameter } | { ok: false; fehler: string; feld?: string };

export interface BauOptionen {
  signal: AbortSignal;
  cache: TeilCache; // Teil-Cache des Laufs: werkzeug(w), teil(schluessel, bauen) – gleiche Teile ohne Kernaufruf
  belegen(h: Handle): void; // JEDES neue Handle, das nicht aus dem Cache kommt (auch Zwischenstände)
}

// Bezugsfläche für Merkmale: Rolle, Flächen-Tag im Ergebnis und ihr Rahmen (Ursprung, u, v; n = u × v nach außen)
export interface Bezug {
  rolle: string;
  tag: Tag;
  rahmen: { ursprung: Vec3; u: Vec3; v: Vec3 };
}

export interface TeilErgebnis {
  rolle: string; // „boden“, „deckel“, „knopf-3“ – im Satz eindeutig
  name: string; // Objektname für neue Teile (bekommt eine laufende Nummer: „Boden 1“)
  // false: der Name trägt schon seine Nummer im Satz (Probenpaar „Scharnier-Probe 3 · Klappe“) und bleibt, wie er ist –
  // sonst stünden zwei Nummern darin. Gleichnamige Teile einer zweiten Probe unterscheidet ihre Satzgruppe.
  nummeriert?: false;
  handle: Handle; // Körper, teillokal; eine Serie darf sich ein Handle teilen
  anordnung: Matrix4; // Platzierung neuer Teile (Drucklage); beim Bearbeiten bleibt die der Objekte
  druckOben?: Vec3; // lokale Druckrichtung, wo die Einbaulage abweicht
  druckbar: boolean;
  einheit?: string; // starre Druckeinheit, z. B. „pip-1“ – gleiche Kennung ⇒ gleiche Einheit
  bezuege?: Bezug[];
}

export interface BauErgebnis {
  daten?: Record<string, unknown>;
  teile: TeilErgebnis[]; // mindestens eins
  info: InfoZeile[];
  hinweise: string[];
}

// Fragen des Dialogs (Befehlsleiste/Seite über den Rahmen; das Regler-Panel zeigt dieselben Felder). Felder und
// Gruppen tragen als Id den Parameternamen: Antworten setzen ihn, die Felder zeigen seinen aktuellen Wert.
export interface Fragen {
  hinweis?: string;
  felder: Feld[];
  gruppen?: WahlGruppe[];
  info?: InfoZeile[];
}

export interface MassAbbildung {
  param: string;
  faktor: number; // Parameter-Änderung je mm Maß-Änderung (Radius: ½)
  schritt?: number; // Raster des Maßes in mm (Gridfinity: 42) – die Änderung wird darauf gerundet
}

export interface ErzeugerDef<P extends Parameter = Parameter, Plan = unknown> {
  art: string; // „gehaeuse“ – steht im Projekt
  version: number; // aktuelle Version der Parameter (ganze Zahl ≥ 1)
  befehl: string; // Befehls-Id, z. B. „erzeuger.gehaeuse“ (Vorgaben merken, Fern-Bearbeiten)
  name: string; // „Gehäuse“ – Verlaufsschritt, Gruppenname
  schema: z.ZodType<P>; // vollständiger Parametersatz (Listen über param.ts listenParam)
  vorgaben(): P; // Startwerte (daten/startwerte.ts) und Konstruktionsvorgaben – „zuletzt benutzt“ legt der Ablauf darüber
  // Ältere Version → Parameter der aktuellen (Schema prüft danach). Fehlt sie, ist eine ältere Version nur lesbar.
  // `k` (nur beim Lesen eines 0.8-Projekts, daten/migration.ts): der alte Profil-Schnappschuss – migrieren wählt die
  // Parameter so, dass ein Neurechnen dieselbe Geometrie ergibt (Regel „Geometrie bleibt“).
  migrieren?(alt: Parameter, von: number, k?: MigrationsKontext): Parameter;
  // Kern-Erzeuger planen sofort; ein Erzeuger aus einem Plugin plant in seiner Zelle und antwortet später
  // (docs/plugins.md#bausteine). Wer den Plan braucht, wartet darauf (ablauf.ts planen).
  plan(p: P): PlanErgebnis<Plan> | Promise<PlanErgebnis<Plan>>;
  // Werte angleichen, bevor geplant wird (Kern-Erzeuger machen das im Schema mit preprocess): eine
  // Vorlage setzt beim Wechsel ihre Maße, ein Maß folgt einem anderen. Liefert die vollständigen, geprüften Werte –
  // dasselbe Objekt, wenn sich nichts ändert; idempotent. Läuft in ablauf.ts planen vor jedem Plan.
  normalisieren?(p: P): Promise<P>;
  bauen(kern: KernV2, plan: Plan, o: BauOptionen): Promise<BauErgebnis>;
  fragen?(p: P): Fragen; // fehlt: nur Enter (übernehmen) und Esc
  // Wahlgruppen, die Zahlenwerte setzen: Gruppe → Option → Parameter, z. B. passung → eng → { spiel: 0,15 }.
  // Die Wahl schreibt die Werte ins Feld, danach sind sie frei änderbar.
  kopplung?: Readonly<Record<string, Readonly<Record<string, Readonly<Parameter>>>>>;
  mehrteilVorschau?: boolean; // Teile einzeln darstellen, ohne Boolean nur für die Vorschau
  // Maße am Objekt (Breite x, Tiefe y, Höhe z der lokalen Hülle) → Parameter += Δ·faktor (bei `schritt`
  // gerundet). Gekoppelte Maße (Zylinder: x und y) nennen denselben Parameter. Fehlt ein Maß, gilt die Wand-Regel.
  masse?: Readonly<Partial<Record<"x" | "y" | "z", MassAbbildung>>>;
  rollen?: readonly string[]; // Flächenrollen, die Körper dieser Art tragen (z. B. „oben“, „mantel“)
  // Verbundene Merkmale ändern Basis und Partner atomar statt unabhängige Satzteile zu ersetzen.
  ausfuehren?(k: Kontext, o: { bearbeite?: string; setzen?: Parameter }): Promise<void>;
  // Kommt der Erzeuger aus einem Plugin (plugins/bruecke.ts), steht es an jedem gebauten Objekt – fehlt das Plugin
  // später, nennt die Sperre es beim Namen (registry.ts „plugin_fehlt“).
  plugin?: { readonly id: string; readonly name: string; readonly version?: string };
}

// Lose Form für Register und Ablauf (die Pakete schreiben ErzeugerDef<IhreParameter, IhrPlan>; Methoden-Parameter
// sind in TS bivariant, darum passt jede solche Definition hierher)
export type BeliebigerErzeuger = ErzeugerDef<Parameter, unknown>;
