// Formwerk-Plugin-Schnittstelle, api 1 – Typen für Plugin-Autoren.
//
// Ein Plugin ist ein Ordner mit plugin.json ({ id, name, version, api: 1, beschreibung }) und plugin.js: ein
// eigenständiges ES-Modul ohne import/require, dessen Standard-Export beim Start einmal mit `fw` aufgerufen wird.
// Es läuft in einer Zelle (eigener Worker ohne Netz, Dateien und DOM) und spricht mit Formwerk nur über `fw` und
// den Kern, den `bauen` bekommt. Alles, was die Zelle verlässt (Beschreibung, Plan, Ergebnis), muss sich klonen
// lassen (structuredClone) – keine Funktionen, Klassen oder Symbole darin.
//
// In plugin.js per JSDoc einbinden:
//   /** @param {import("../formwerk").Formwerk} fw */
//   export default function (fw) { fw.erzeuger({ … }); }
// Vorlagen: plugins/vase/plugin.js (ein Erzeuger), plugins/gridfinity/plugin.js (zwei Erzeuger mit Vorschau-Stufen,
// Dialog nach den Werten, Teil-Cache und Werkzeugen).

export type Vec3 = [number, number, number];
/** Querschnitt für kern.loft: Ellipse oder geschlossener Spline durch Punkte. */
export type LoftQuerschnitt =
  | { art: "ellipse"; mitte: Vec3; normale: Vec3; xAchse: Vec3; a: number; b: number }
  | { art: "spline"; punkte: Vec3[] };
/** 4×4-Matrix, spaltenweise (wie three.js), 16 Zahlen. */
export type Matrix4 = number[];
/** Nummer eines Körpers, einer Kurve oder eines Bereichs im Kern – gilt nur während des einen bauen-Rufs. */
export type Handle = number;
/** Nummer einer Fläche oder Kante. */
export type Tag = number;

// ── Parameter ──

interface ParamGemeinsam {
  /** Anzeigename, Vorgabe: der Schlüssel. Höchstens 60 Zeichen. */
  name?: string;
  /** Überschrift in der rechten Spalte, unter der das Feld steht. */
  abschnitt?: string;
  /** Wo das Feld steht: Befehlsleiste oder rechte Spalte. Vorgabe: Zahlen in der Leiste; Regler, Texte, Wahlen und Schalter rechts – Schalter mit Taste in der Leiste. */
  ort?: "leiste" | "seite";
  /** Nie im Dialog – z. B. eingefrorene Maße als JSON-Text; setzen lässt er sich über die Fernsteuerung und den Plan. */
  versteckt?: boolean;
}
export interface ZahlOptionen extends ParamGemeinsam {
  min?: number;
  max?: number;
  /** Raster für Schieber und Pfeiltasten; bei fw.anzahl Vorgabe 1. */
  schritt?: number;
  /** Schieberegler statt Zahlenfeld – braucht min und max. */
  regler?: boolean;
  /** Grauer Text im leeren Feld (höchstens 40 Zeichen). */
  platzhalter?: string;
  /** false: keine Einheit am Feld (fw.anzahl zeigt sonst „×“, fw.mm „mm“) – z. B. für „Breite (Zellen)“. */
  einheit?: false;
  /** Am Feld „◇ Startwert“ zeigen – ein Klick setzt auf `start` zurück. */
  startwert?: boolean;
  /**
   * Feste Auswahl (1–20 Werte, innerhalb min/max): zusätzlich zum Zahlfeld eine Wahl gleichen Namens, deren Optionen die Zahl
   * setzen – z. B. Passung { wert: -0.1, name: "fester" }, { wert: 0, name: "Sitz" }, { wert: 0.1, name: "lockerer" }.
   * Gewählt ist ein Eintrag nur, wenn die Zahl genau auf seinem Wert steht; getippte Zwischenwerte bleiben möglich.
   */
  auswahl?: readonly { wert: number; name?: string; hinweis?: string }[];
  /** Nur mit `auswahl`: Kleinbuchstabe, schaltet zum nächsten Eintrag (Regeln wie bei der Wahl). */
  taste?: string;
}
export interface SchalterOptionen extends ParamGemeinsam {
  /** Kleinbuchstabe: der Schalter steht als Wahl an/aus in der Leiste, die Taste schaltet um. Nicht doppelt und keine Taste, die Formwerk während eines Befehls braucht (Formwerk prüft das beim Anmelden). */
  taste?: string;
}
export interface TextOptionen extends ParamGemeinsam {
  /** Höchstlänge (ganze Zahl ≥ 1, gedeckelt durch Formwerk). */
  max?: number;
}
export interface WahlOptionen extends ParamGemeinsam {
  /** Kleinbuchstabe: schaltet zur nächsten Option, mit Umschalt zurück. Mit `stufen` ist V vergeben (Vorschau). */
  taste?: string;
}
export type WahlWert = string | { wert: string; name?: string; hinweis?: string };

export type ZahlParam = Readonly<ZahlOptionen & { typ: "zahl" | "mm" | "grad" | "anzahl"; start: number }>;
export type SchalterParam = Readonly<SchalterOptionen & { typ: "schalter"; start: boolean }>;
export type TextParam = Readonly<TextOptionen & { typ: "text"; start: string }>;
export type WahlParam = Readonly<WahlOptionen & { typ: "wahl"; start: string; werte: readonly WahlWert[] }>;
export type ParamDef = ZahlParam | SchalterParam | TextParam | WahlParam;

/** Was `plan(p)` bzw. `bauen` als Parameter bekommt: je Schlüssel der aktuelle Wert. */
export type ParameterWerte = Record<string, number | boolean | string>;

// ── Beschreibung eines Erzeugers ──

export interface InfoZeile {
  name?: string;
  wert: string;
}

export interface MassAbbildung {
  /** Zahl-Parameter, den ein Maß am Objekt ändert. */
  param: string;
  /** Parameter += Δ · faktor (Vorgabe 1, nie 0). */
  faktor?: number;
  /** Raster in mm, auf das die Änderung gerundet wird. */
  schritt?: number;
}

export interface Beispiel {
  /** Antworten wie in der Fernsteuerung: "breite=40", Zahlen, zuletzt "fertig". */
  antworten: (string | number)[];
  /** In Worten, was entsteht. */
  ergebnis: string;
  /** Prüfwerte: Anzahl neuer Objekte, Volumen in mm³, Hülle. */
  erwartet?: { neu?: number; volumen?: number; min?: Vec3; max?: Vec3 };
}

export interface Teil {
  /** Rolle im Erzeuger, z. B. "deckel" – bleibt über Neuberechnungen gleich, im Ergebnis eindeutig. */
  rolle: string;
  name: string;
  /** Mehrere Teile dürfen denselben Körper nennen (gleiche Kacheln); auch ein Körper aus kern.cache geht. */
  handle: Handle;
  /** Lage in der Szene, Vorgabe: Einheitsmatrix. */
  anordnung?: Matrix4;
  /** Welche Richtung beim Druck oben liegt. */
  druckOben?: Vec3;
  /** Vorgabe true. */
  druckbar?: boolean;
}

export interface BauErgebnis {
  /** Mindestens ein Teil. Nicht genannte Körper räumt Formwerk ab. */
  teile: Teil[];
  info?: InfoZeile[];
  hinweise?: string[];
}

export interface BauOptionen {
  /** Bricht der Nutzer ab oder baut neu, wird das Signal ausgelöst – danach scheitert jede Kern-Anfrage. */
  signal: AbortSignal;
  /**
   * "voll" = der Körper; "umriss" = schnelle Vorschau (nur mit `stufen`: z. B. die Hülle als Quader). Ein Umriss kommt
   * nie in die Szene – Enter und die Fernsteuerung bauen immer voll.
   */
  stufe: "umriss" | "voll";
  /** Fortschritt melden (0…1), gedrosselt auf eine Meldung je 100 ms; steht bei längeren Bauten in der Meldungszeile. */
  fortschritt(anteil: number, text?: string): void;
}

/** Was `plan(p)` liefert. */
export interface PlanErgebnis<Plan> {
  /** Was `bauen` bekommt – nur Daten. */
  plan: Plan;
  /** Zeilen unter den Feldern (errechnete Maße …). */
  info?: InfoZeile[];
  /** Kurze Hinweise, die nach dem Übernehmen in der Meldungszeile stehen (z. B. „Fächer auf 12 begrenzt“). */
  hinweise?: string[];
  /**
   * Nur mit `stufen`: "umriss", wenn der volle Körper für eine automatische Vorschau zu teuer ist – dann zeigt die
   * Vorschau den Umriss, bis der Nutzer V drückt. Vorgabe "voll" (im WASM-Kern zeigt sie trotzdem erst den Umriss).
   */
  vorschau?: "voll" | "umriss";
}

/**
 * Was `fragen(p)` liefert: Änderungen am Dialog für genau diese Werte – nie neue Felder. Parameter, Schema und Grenzen
 * stehen fest; was von den Werten abhängt, prüft plan(p).
 */
export interface FragenUeberlagerung {
  /** Text über den Feldern statt des festen `hinweis`. */
  hinweis?: string;
  /** Parameter, die gerade nicht gelten (z. B. das Magnetloch ohne Magnete). */
  verstecken?: string[];
  /** Je Zahl-Parameter: andere Grenzen, Namen, Einheit (null = keine) oder Platzhalter (z. B. { faecher: { max: 12, platzhalter: "max 12" } }). */
  felder?: Record<string, { name?: string; einheit?: "mm" | "°" | "×" | null; min?: number; max?: number; schritt?: number; platzhalter?: string }>;
  /** Je Wahl (und Schalter mit Taste: Werte "true"/"false"): Optionen umbenennen, erklären, sperren oder verstecken. Die gewählte bleibt sichtbar. */
  optionen?: Record<string, Record<string, { name?: string; hinweis?: string; gesperrt?: boolean; versteckt?: boolean }>>;
  /** Zusätzliche Zeilen unter den Feldern. */
  info?: InfoZeile[];
}

export interface ErzeugerDef<P extends ParameterWerte = ParameterWerte, Plan = unknown> {
  /**
   * Beginnt mit einem Kleinbuchstaben; Kleinbuchstaben, Ziffern und Bindestriche (nicht am Ende, nicht doppelt, keine
   * Ziffer direkt nach einem Bindestrich), höchstens 48 Zeichen; eindeutig im Plugin. Gespeichert wird sie im Namensraum
   * des Plugins als „<plugin-id>--<art>“, der Befehl heißt „erzeuger.<pluginId>.<art>“ (Bindestriche werden zu
   * Großbuchstaben: „kisten-bau“ + „box-hoch“ → „erzeuger.kistenBau.boxHoch“). Nie umbenennen – alte Projekte finden
   * ihre Objekte über diese Art.
   */
  art: string;
  /**
   * Ganze Zahl ab 1. Vorerst nicht erhöhen: `migrieren` geht noch nicht über die Brücke, gespeicherte Objekte einer
   * älteren Version wären danach nur lesbar. Neue Parameter mit Startwert ergänzen – gespeicherte Objekte ohne den
   * Schlüssel bekommen ihn, er muss also die bisherige Form ergeben (z. B. eine neue Option „aus“) –, vorhandene nicht umdeuten.
   */
  version: number;
  name: string;
  parameter: Record<string, ParamDef>;
  /** Fester Text über den Feldern (höchstens 200 Zeichen). */
  hinweis?: string;
  /** Feste Zeilen unter den Feldern; was plan() errechnet, kommt je Aufruf dazu. */
  info?: InfoZeile[];
  /** Eigene Hilfe für die Fernsteuerung. */
  hilfe?: { ablauf?: string[]; hinweise?: string[] };
  /** Eintrag in Suche und Band. */
  katalog?: { symbol?: string; kategorie?: "vorlagen" | "grundkoerper"; suchbegriffe?: string[]; beschreibung?: string };
  /** Wunsch-Tastenkürzel; belegte Tasten bekommt das Plugin nicht. */
  taste?: string;
  /** Maße am Objekt (lokale Hülle x/y/z) → Parameter. */
  masse?: Partial<Record<"x" | "y" | "z", MassAbbildung>>;
  /** Eine Wahl setzt andere Parameter: { wahl: { wert: { parameter: wert } } }. */
  kopplung?: Record<string, Record<string, ParameterWerte>>;
  /** Vorschau über die Mehrteil-Liste statt als Einzelkörper. */
  mehrteilVorschau?: boolean;
  /**
   * Vorschau-Stufen: `bauen` kann mit o.stufe "umriss" schnell eine Hülle liefern. Dann zeigt die Vorschau im WASM-Kern
   * und über dem Budget (plan → vorschau: "umriss") nur den Umriss, V rechnet den Körper, Enter baut ihn immer.
   * Braucht mindestens einen Parameter; „vorschau“ ist als Name vergeben, V als Taste.
   */
  stufen?: boolean;
  beispiele?: Beispiel[];
  /** Parameter prüfen und alles vorrechnen, was ohne Kern geht. Wirft fw.fehler(text, feld) bei falschen Werten. */
  plan?(p: P): PlanErgebnis<Plan> | Promise<PlanErgebnis<Plan>>;
  /**
   * Der Dialog zu diesen Werten (läuft nach plan im selben Ruf, für Objekte der Szene auch allein): verstecken, Grenzen,
   * Optionen sperren … – rein, schnell, ohne Kern. Nur schlichte Daten (Objekte, Listen, Text, Zahl, an/aus), höchstens
   * 32 Ebenen tief und als JSON höchstens 64 000 Zeichen – sonst lehnt Formwerk die Antwort ab.
   */
  fragen?(p: P): FragenUeberlagerung | Promise<FragenUeberlagerung>;
  /**
   * Werte angleichen, bevor Formwerk plant – im Dialog, über die Fernsteuerung und bei „Maße am Objekt“, nicht beim
   * Laden gespeicherter Objekte. Beispiele: eine Vorlage setzt beim Wechsel ihre Maße (dafür einen versteckten Parameter
   * mitführen, der die zuletzt angewandte Vorlage nennt), ein Maß folgt einem anderen. Bekommt alle Werte, liefert die
   * geänderten (oder alle, oder nichts); Formwerk prüft sie mit den Parametern. Muss idempotent sein: angeglichene
   * Werte noch einmal angeglichen ändern sich nicht. Ein fw.fehler(text, feld) lehnt die Eingabe ab wie plan.
   * Wird das Plugin neu geladen, während ein Dialog offen ist, gleicht Formwerk die Werte mit dem neuen Code noch
   * einmal an und plant neu; Enter übernimmt erst, was danach gezeigt wurde.
   */
  normalisieren?(p: P): Partial<P> | void | Promise<Partial<P> | void>;
  /** Noch nicht unterstützt (die Brücke ruft es nicht; der Verlauf zeigt den Namen). Kurze Beschreibung, z. B. "80 × 150 mm". */
  kurz?(p: P): string | Promise<string>;
  /** Noch nicht unterstützt (siehe `version`). Parameter einer älteren Version auf die aktuelle bringen. */
  migrieren?(alt: unknown, von: number): unknown | Promise<unknown>;
  /** Körper bauen. Bekommt den Plan (ohne plan(): die Parameter). */
  bauen(plan: Plan, kern: Kern, o: BauOptionen): BauErgebnis | Promise<BauErgebnis>;
}

// ── Kern ──

export interface Ebene {
  ursprung: Vec3;
  /** Einheitsvektor */
  normale: Vec3;
  /** Einheitsvektor in der Ebene */
  xRichtung: Vec3;
}

export type KurvenDef =
  | { art: "linie"; a: Vec3; b: Vec3 }
  | { art: "polylinie"; punkte: Vec3[]; geschlossen: boolean }
  | { art: "kreis"; mitte: Vec3; normale: Vec3; radius: number }
  /** Bogen durch drei Punkte */
  | { art: "bogen3"; a: Vec3; m: Vec3; b: Vec3 }
  /** interpolierend */
  | { art: "spline"; punkte: Vec3[] };

export interface FlaechenInfo {
  tag: Tag;
  typ: "eben" | "zylinder" | "kegel" | "kugel" | "torus" | "bspline" | "sonstige";
  flaeche: number;
  mitte: Vec3;
  ebene?: Ebene;
  achse?: { punkt: Vec3; richtung: Vec3; radius: number; halbwinkel?: number; kleinerRadius?: number; bohrung?: boolean };
  kugel?: { mitte: Vec3; radius: number };
}
export interface KantenInfo {
  tag: Tag;
  typ: "linie" | "kreis" | "ellipse" | "bspline" | "sonstige";
  laenge: number;
  a: Vec3;
  b: Vec3;
  mitte: Vec3;
  kreis?: { mitte: Vec3; normale: Vec3; radius: number };
}
export interface Info {
  art: "koerper" | "flaeche" | "kurve" | "sonstige";
  /** mm³ */
  volumen: number;
  /** mm² */
  flaeche: number;
  min: Vec3;
  max: Vec3;
  gueltig: boolean;
  /** Anzahl Volumenkörper */
  koerper: number;
  flaechen: FlaechenInfo[];
  kanten: KantenInfo[];
}
export type MessZiel = { handle: Handle; tag?: Tag } | { punkt: Vec3 };

/**
 * Der Kern, wie `bauen` ihn sieht – gültig nur für diesen einen Ruf. Jede Methode ist eine Anfrage an Formwerk.
 * Fehler kommen als Error mit `code` ("ungueltige_eingabe", "geometrie_fehlgeschlagen", "abgebrochen" …).
 */
export interface Kern {
  quader(d: { ecke: Vec3; groesse: Vec3 }): Promise<Handle>;
  zylinder(d: { basis: Vec3; achse: Vec3; radius: number; hoehe: number }): Promise<Handle>;
  kugel(d: { mitte: Vec3; radius: number }): Promise<Handle>;
  /** Kegel(stumpf): radius1 in basis, radius2 in basis + achse·hoehe; ein Radius darf 0 sein. */
  kegel(d: { basis: Vec3; achse: Vec3; radius1: number; radius2: number; hoehe: number }): Promise<Handle>;
  kurve(def: KurvenDef): Promise<Handle>;
  /** Geschlossene Bereiche aus allen Kurven auf einer Ebene. */
  regionen(ebene: Ebene, kurven: Handle[]): Promise<Handle[]>;
  hochziehen(profil: Handle, hoehe: number, o?: { richtung?: Vec3 }): Promise<Handle>;
  /** Ebenes Profil um eine Achse in der Profilebene drehen; winkel in Grad (Vorgabe 360), start Vorgabe 0. */
  drehen(profil: Handle, achse: { punkt: Vec3; richtung: Vec3 }, o?: { winkel?: number; start?: number }): Promise<Handle>;
  vereinen(ziel: Handle, werkzeuge: Handle | Handle[]): Promise<Handle>;
  abziehen(ziel: Handle, werkzeuge: Handle | Handle[]): Promise<Handle>;
  schneiden(ziel: Handle, werkzeuge: Handle | Handle[]): Promise<Handle>;
  /** Neue Form mit eingebackener Matrix. */
  einbacken(handle: Handle, matrix: Matrix4): Promise<Handle>;
  /** Kanten als Tags – oder `{ ebene, hoehe }`: alle Kanten, die ganz in dieser Ebene (um `hoehe` längs der Normale verschoben) liegen. */
  fase(koerper: Handle, kanten: Tag[] | KantenEbene, breite: number): Promise<Handle>;
  rundung(koerper: Handle, kanten: Tag[] | KantenEbene, radius: number): Promise<Handle>;
  /** Schale: Flächen `offen` entfernen, Wand `dicke` nach innen (Vorgabe) oder außen. */
  schale(koerper: Handle, offen: Tag[], dicke: number, richtung?: "innen" | "aussen"): Promise<Handle>;
  /**
   * Körper durch mindestens zwei geschlossene Querschnitte, in Reihenfolge: Ellipsen (Halbachse a entlang xAchse,
   * b quer dazu, Ebene senkrecht zu normale) oder geschlossene Splines durch Punkte (mindestens drei, Startpunkt nicht
   * wiederholen). `ruled: true` verbindet gerade statt glatt, `solid: false` lässt die Enden offen. Nähte werden
   * angeglichen, damit nichts verdrillt. Gibt es den Loft im Kern noch nicht (älteres Formwerk, nativer Kern vor
   * Einbau), fehlt die Methode bzw. die Anfrage endet mit `nicht_unterstuetzt` – Plugins fallen dann zurück.
   */
  loft?(querschnitte: LoftQuerschnitt[], optionen?: { solid?: boolean; ruled?: boolean; glaetten?: boolean }): Promise<Handle>;
  info(handle: Handle): Promise<Info>;
  messen(a: MessZiel, b: MessZiel): Promise<unknown>;
  netz(handle: Handle, qualitaet?: "vorschau" | "anzeige" | "export"): Promise<unknown>;
  /** Zwischenkörper früh freigeben (sonst räumt Formwerk nach dem Ruf ab). */
  freigeben(handles: Handle | Handle[]): Promise<void>;
  /** Werkzeug als Daten bauen (wie Formwerks eigene Erzeuger) – der Körper gehört dem Bau. */
  werkzeug(w: Werkzeug): Promise<Handle>;
  /**
   * Teil-Cache des laufenden Befehls: gleiche Schlüssel, gleicher Körper – auch über Vorschauen hinweg, ohne neuen
   * Kernaufruf. Körper aus dem Cache gehören dem Cache: als Eingabe und als Teil des Ergebnisses ja, freigeben nein.
   */
  cache: {
    /** Fehlt der Schlüssel, baut `bauen()` den Körper (er geht an den Cache über); der Schlüssel enthält alle Maße. */
    teil(schluessel: string, bauen: () => Promise<Handle>): Promise<Handle>;
    werkzeug(w: Werkzeug): Promise<Handle>;
  };
  /** Rohe Anfrage nach dem Kernprotokoll – nur, wenn eine Methode oben fehlt. */
  anfrage(art: string, daten: unknown): Promise<unknown>;
}

/** Kanten einer Ebene: Anfang, Mitte und Ende im Abstand `hoehe` (Vorgabe 0) längs der Normale. */
export interface KantenEbene {
  ebene: Pick<Ebene, "ursprung" | "normale">;
  hoehe?: number;
  toleranz?: number;
}

/** Wofür ein Werkzeug gedacht ist (nur Beschreibung; Vorgabe „schaft“). */
export type WerkzeugRolle = "schaft" | "kopf" | "mutter" | "einsatz" | "fase";
/** Werkzeuge (alles in mm, Weltkoordinaten des Teils). Lange Punktlisten baut kern.cache.werkzeug ohne Cache. */
export type Werkzeug =
  | { art: "quader"; ecke: Vec3; groesse: Vec3 }
  | { art: "zylinder"; basis: Vec3; achse: Vec3; radius: number; hoehe: number; rolle?: WerkzeugRolle }
  | { art: "kegel"; basis: Vec3; achse: Vec3; radius1: number; radius2: number; hoehe: number; rolle?: WerkzeugRolle }
  /** Geschlossene Polylinie, längs `richtung` um `hoehe` hochgezogen. */
  | { art: "prisma"; ebene: Ebene; punkte: Vec3[]; richtung: Vec3; hoehe: number; rolle?: WerkzeugRolle }
  /** Rechteck mit runden Ecken (Mitte in der Ebene), längs der Normale um `hoehe` hochgezogen. */
  | { art: "rundquader"; ebene: Ebene; mitte: [number, number]; breite: number; tiefe: number; radius: number; hoehe: number }
  /** Achteck mit Inkreis r, von basis längs achse um hoehe; Flächen quer zu u. */
  | { art: "achteck"; basis: Vec3; achse: Vec3; u: Vec3; r: number; hoehe: number };

// ── fw ──

export interface Formwerk {
  /** Version der Schnittstelle. */
  readonly api: 1;
  /** Die Grundebene (Z = 0, Normale +Z). */
  readonly bett: Readonly<Ebene>;
  /** Verschiebung als Matrix (für anordnung und einbacken). */
  verschiebung(d: Vec3): Matrix4;
  /** Zahl ohne Einheit (Anteile, Faktoren). */
  zahl(start: number, o?: ZahlOptionen): ZahlParam;
  mm(start: number, o?: ZahlOptionen): ZahlParam;
  grad(start: number, o?: ZahlOptionen): ZahlParam;
  /** Ganze Zahl. */
  anzahl(start: number, o?: ZahlOptionen): ZahlParam;
  schalter(start: boolean, o?: SchalterOptionen): SchalterParam;
  text(start: string, o?: TextOptionen): TextParam;
  wahl(start: string, werte: readonly WahlWert[], o?: WahlOptionen): WahlParam;
  /** Absage für den Nutzer (falsche Werte); mit `feld` markiert Formwerk den Parameter. Steht ohne Stelle in plugin.js da und nicht in der Konsole – Programmfehler einfach werfen. */
  fehler(text: string, feld?: string): Error;
  /** Erzeuger anmelden – nur während der Standard-Export läuft. Gibt eine Abmeldung zurück. */
  erzeuger<P extends ParameterWerte, Plan>(d: ErzeugerDef<P, Plan>): () => void;
}
