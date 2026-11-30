// Datei- und Fensterzugriff: über das Electron-Preload, im reinen Browser mit Ersatzlösungen.

import { tr } from "./sprache/sprache.ts";

export type Startprojekt = { ok: true; pfad: string; name: string } | { ok: false; roh: string; text: string };
export interface DesktopBruecke {
  oeffnen(art: "projekt" | "step"): Promise<{ name: string; pfad: string; daten: Uint8Array } | null>;
  speichern(vorschlag: string, daten: Uint8Array, pfad: string | null): Promise<string | null>;
  // Weitere Exportdateien exklusiv anlegen; vorhandene Namen erhalten einen Suffix.
  speichernNeu?(pfad: string, daten: Uint8Array): Promise<string>;
  autosaveSchreiben(json: string): Promise<void>;
  autosaveLesen(): Promise<string | null>;
  // „Im Slicer öffnen“ (1.0): einstellung = Einstellungen → Allgemein (fehlt: OrcaSlicer zuerst); slicerFinden für die Anzeige
  // (das eigene Programm hält der Hauptprozess selbst – slicerEigenWaehlen öffnet dort den Dateidialog)
  slicerOeffnen(name: string, daten: Uint8Array, einstellung?: { wahl: string }): Promise<string>;
  slicerFinden?(wahl: string): Promise<{ name: string; wo: string } | null>;
  slicerEigenWaehlen?(): Promise<{ name: string; wo: string } | null>;
  zoomSetzen?(faktor: number): void; // 1.0 UI-Skalierung (webFrame-Zoom)
  fenster(aktion: "min" | "max" | "zu"): void;
  // Datei mit Endungen wählen bzw. per Pfad lesen (Bild-Relief). Der Hauptprozess erlaubt nur Bild-Endungen
  // (electron/main.cjs LESE_ENDUNGEN), begrenzt die Größe und prüft Pfade wie die Fernsteuerung. Optional: ein älteres
  // Preload kennt sie nicht.
  dateiWaehlen?(endungen: string[], titel?: string): Promise<GewaehlteDatei | null>;
  dateiLesen?(pfad: string, endungen: string[]): Promise<GewaehlteDatei>;
  // ── App-Rahmen, optional wie oben ──
  // Autosave der Oberfläche 2.0 in den Sitzungsordner (userData/autosave): Projekt-3MF + Angaben; bleibt nach einem
  // Absturz liegen und wird beim nächsten Start angeboten, ein sauberes Beenden räumt ihn weg. Was eine frühere Sitzung
  // hinterlassen hat, legt der Hauptprozess beiseite (userData/autosave-vorher, electron/sitzung.cjs): sitzungLesen
  // liefert die jüngste wartende Wiederherstellung, sitzungLoeschen räumt nur den Autosave der laufenden Sitzung weg,
  // und erst sitzungEntscheiden (wiederherstellen | verwerfen) nimmt eine wartende fort – es liefert die nächste.
  // Beide liefern dazu die Marke der Ablage; Schreiben und Löschen nennen sie, mit einer veralteten (ein Autosave, der
  // vor dem Wiederherstellen begann) ändert der Hauptprozess nichts. Ein älterer Hauptprozess liefert die Sicherung
  // selbst (ohne Marke) und kennt kein sitzungEntscheiden.
  sitzungSchreiben?(daten: Uint8Array, info: string, marke?: number): Promise<void>;
  sitzungLesen?(): Promise<SitzungStand | SitzungDatei | null>;
  sitzungLoeschen?(marke?: number): Promise<void>;
  sitzungEntscheiden?(kennung: string, wahl: "wiederherstellen" | "verwerfen"): Promise<SitzungStand | SitzungDatei | null>;
  // Zuletzt geöffnetes Projekt per Pfad lesen (nur .3mf)
  projektLesenPfad?(pfad: string): Promise<GewaehlteDatei>;
  // Projekt aus der Befehlszeile (`formwerk teil.3mf`, Doppelklick): beim Start einmal abholen; später (zweiter Start
  // bei laufender App) kommt es als Ereignis. Der Hauptprozess hat den Pfad schon geprüft.
  startprojektHolen?(): Promise<Startprojekt | null>;
  beiProjektOeffnen?(f: (r: Startprojekt) => void): void;
  // Projekt speichern mit Sicherungskopien („name (Sicherung 1).3mf“ …) der bisherigen Datei. Gespeichert, aber die
  // Sicherungskopie ist nicht gelungen: { pfad, warnung } statt des Pfads (speicherWarnungNehmen unten)
  speichernMitSicherung?(vorschlag: string, daten: Uint8Array, pfad: string | null, sicherungen: number): Promise<string | { pfad: string; warnung?: string } | null>;
  protokollOeffnen?(): Promise<string>;
  vollbild?(): void;
  // Ungespeichert-Stand für die Nachfrage beim Schließen; der Hauptprozess fragt dann über schliessenAnfrage
  ungespeichertMelden?(ja: boolean): void;
  beiSchliessenAnfrage?(f: () => void): void;
  schliessenBestaetigt?(): void;
  schliessenAbgebrochen?(): void; // 1.3: Nachfrage beim Schließen abgebrochen – ein geplanter Neustart entfällt
  // ── Import aller Formate, optional wie oben ──
  // Dateiwahl mit Filtergruppen, mehrere Dateien; je Datei Daten oder ein Lesefehler (zu groß, kein Zugriff)
  importWaehlen?(filter: { name: string; endungen: readonly string[] }[]): Promise<ImportGewaehlt[] | null>;
  // Pfad einer abgelegten Datei (Ziehen und Ablegen); "" ohne Pfad
  pfadVonDatei?(datei: File): string;
  // .scad mit dem installierten OpenSCAD rendern (Hauptprozess, electron/openscad.cjs); Abbruch und Fortschritt per id
  openscadRendern?(id: number, auftrag: { pfad?: string; text?: string; zeitlimitMs?: number }): Promise<{ daten: Uint8Array; format: "stl" | "svg"; meldungen: string[] }>;
  openscadAbbrechen?(id: number): void;
  beiOpenscadFortschritt?(f: (id: number, zeile: string) => void): void;
  // ── Schriften (Text zu Objekt), optional wie oben ──
  // Alle Schriften der Systemordner (electron/schriften.cjs), bei jedem Aufruf neu eingelesen (neu installierte
  // Schriften ohne Neustart); Bytes einer Schrift aus der Liste bzw. einer eigenen Datei (Pfad); Datei wählen
  schriftenListe?(): Promise<SchriftListe>;
  schriftLesen?(pfad: string): Promise<Uint8Array>;
  schriftWaehlen?(): Promise<GewaehlteDatei | null>;
  // ── Rezept-Regal, optional wie oben: Dateien im Nutzerordner, siehe electron/rezepte-regal.cjs ──
  regalListe?(): Promise<RegalAntwort<{ id: string; name: string; parameter: string[]; quelle?: { client: string; datum: string }; ungueltig?: string }[]>>;
  regalLesen?(id: string): Promise<RegalAntwort<string>>;
  regalSchreiben?(id: string, text: string, ueberschreiben: boolean): Promise<RegalAntwort<undefined>>;
  // ── Plugin-Regal (docs/plugins.md#verteilen), optional wie oben: electron/plugin-regal.cjs ──
  pluginsListe?(): Promise<RegalAntwort<PluginEintrag[]>>;
  pluginLesen?(id: string): Promise<RegalAntwort<{ plugin: { id: string; name: string; version: string; code: string }; hash: string; quelle: PluginQuelle }>>;
  // Rückfrage im Hauptprozess (nativer Dialog); abgebrochen ist kein Fehler
  pluginInstallieren?(pfad: string): Promise<RegalAntwort<PluginInstalliert | { abgebrochen: true }>>;
  pluginSchalten?(id: string, an: boolean): Promise<RegalAntwort<{ aus: string[] }>>;
  // Abgeschaltete Ids (für den Rückfall auf die mitgelieferten aus dem Bündel)
  pluginsAus?(): Promise<RegalAntwort<string[]>>;
  // Einstellungen → Plugins: Plugin-Ordner, Entfernen (nur selbst geholte; Ordner in den Papierkorb), Ordner zeigen,
  // „Installieren …“ über einen Dateidialog im Hauptprozess (dann Rückfrage wie beim Ablegen)
  pluginsOrdner?(): Promise<RegalAntwort<string>>;
  pluginEntfernen?(id: string): Promise<RegalAntwort<{ id: string; alterStand: { ort: string; papierkorb: boolean } }>>;
  pluginOrdnerZeigen?(id?: string): Promise<RegalAntwort<{ ordner: string }>>;
  pluginPaketWaehlen?(): Promise<RegalAntwort<PluginInstalliert | { abgebrochen: true }>>;
  // Autorenschleife (docs/plugins.md#erste-schritte): Neues Plugin aus der Vorlage, Kopie zum Ändern (eigene Id), Teilen … (.fwplugin über
  // einen Speichern-Dialog im Hauptprozess), plugin.js im Dateimanager zeigen
  pluginNeu?(name: string): Promise<RegalAntwort<PluginAngelegt>>;
  pluginKopieren?(id: string): Promise<RegalAntwort<PluginAngelegt>>;
  pluginTeilen?(id: string): Promise<RegalAntwort<{ datei: string; bytes: number } | { abgebrochen: true }>>;
  pluginCodeZeigen?(id: string): Promise<RegalAntwort<{ datei: string }>>;
  // Erstwahl: mitgelieferte Plugins, die noch nicht zur Wahl standen; die Antwort (angeboten, davon an)
  pluginErstwahl?(): Promise<RegalAntwort<PluginEintrag[]>>;
  pluginErstwahlSetzen?(angeboten: readonly string[], an: readonly string[]): Promise<RegalAntwort<{ aus: string[]; gesehen: string[] }>>;
  // Doppelklick auf ein .fwplugin (auch bei laufender App): Ergebnis nach der Rückfrage
  beiPluginPaket?(f: (r: RegalAntwort<PluginInstalliert | { abgebrochen: true }>) => void): void;
  // Autorenschleife: ein Plugin im Plugin-Ordner wurde gespeichert, ist nicht lesbar (fehler) oder neu hineingelegt (neu)
  beiPluginGeaendert?(f: (r: PluginGeaendert) => void): void;
  // ── Auto-Updater (0.96), optional wie oben: electron/updater.cjs ──
  updateStand?(): Promise<UpdateAntwort<UpdateOrdnerStand>>;
  updateOrdnerWaehlen?(): Promise<UpdateAntwort<UpdateOrdnerStand & { abgebrochen?: boolean }>>;
  // zurück auf die Vorgabe: kein Ordner (Kanal update-ordner-standard)
  updateOrdnerStandard?(): Promise<UpdateAntwort<UpdateOrdnerStand>>;
  updateSuchen?(): Promise<UpdateAntwort<{ jetzige: string; ordner: string; fund: UpdateFund | null }>>;
  updateInstallieren?(version: string, ordnerName: string): Promise<UpdateAntwort<{ version: string }>>;
  updateOrdnerZeigen?(version: string, ordnerName: string): Promise<UpdateAntwort<object>>;
  updateNeustart?(): Promise<UpdateAntwort<object>>;
  // ── Kern-Host und Neuladen, optional wie oben: electron/kernprozess.cjs, main.cjs ──
  // Neuer Anlauf für einen hängenden oder ausgefallenen Kern-Host (zählt nicht als Fehlstart); den Zustand noch einmal
  // schicken lassen – er kommt als Nachricht an die Seite (KernZustandNachricht), wie Port und Absturz
  kernNeustart?(): void;
  kernZustandAnfordern?(): void;
  // Für den Rest der Sitzung den eingebauten Rechner (WASM): der Hauptprozess beendet den Kern-Host und lädt neu
  kernEingebaut?(): void;
  // Warum die Oberfläche neu geladen wurde – einmal abholen (danach null)
  oberflaecheNeuGeladen?(): Promise<NeuGeladen | null>;
}
// Nachrichten des nativen Kern-Hosts an die Seite (preload.cjs: window.postMessage, Herkunft = eigene Seite)
export type KernHostZustand = "bereit" | "startet" | "ausgefallen" | "aus"; // aus: eingebauter Rechner gewählt
export interface KernZustandNachricht {
  formwerkKern: "zustand";
  zustand: KernHostZustand;
  generation: number;
  fehlstarts: number;
  code?: number | null; // Ende des Hosts, wenn die Nachricht nach einem Absturz kommt
  hinweis?: string; // nur beim Start aus dem Quellbaum: der native Kern passt nicht zu den Quellen (Text der Prüfung)
  // Nur in dem einen Zustand, mit dem der Host meldet, dass er nicht schreiben kann (electron/kernhost.mjs, je Störung
  // einmal): „sicherung“ – Journal oder Shapes nicht gesichert, „diagnose“ – kein Absturz-Bericht, es wird weitergerechnet.
  // code: der Fehler des Betriebssystems (z. B. ENOSPC) oder null, grund: in Worten. app/berechnung.ts zeigt daraus eine
  // Meldung und übergeht, was es nicht kennt.
  meldung?: { art: "sicherung" | "diagnose"; code: string | null; grund: string };
}
// Mit dem Port nach jedem Start des Hosts: was er nicht wiederherstellen konnte (Handles; journalVerloren: alles)
export interface KernPortNachricht {
  formwerkKern: "port";
  generation: number;
  verloren?: number[];
  journalVerloren?: boolean;
}
// Grund des Neuladens (main.cjs): Absturz der Oberfläche (grund wie render-process-gone, text in Worten, mal = wie oft
// in der letzten Minute) oder der Wechsel auf den eingebauten Rechner
export type NeuGeladen = { art: "absturz"; grund: string; text: string; mal: number } | { art: "eingebaut" };
// Eine wartende Wiederherstellung, wie der Hauptprozess sie liefert. info: Text von info.json – null, wenn sie fehlt
// oder unlesbar ist (dann gelten datei und zeit der Projektdatei); kennung: für sitzungEntscheiden; weitere: wie viele
// außer dieser noch warten. Ein älterer Hauptprozess liefert nur daten und info.
export interface SitzungDatei {
  daten: Uint8Array;
  info: string | null;
  kennung?: string;
  zeit?: string;
  datei?: string;
  weitere?: number;
}
// Antwort auf sitzungLesen und sitzungEntscheiden (electron/sitzung.cjs): die Marke der Ablage (fehlt bei einem älteren
// Hauptprozess), die jüngste wartende Wiederherstellung (oder null) und – nach dem Wiederherstellen – eine Warnung,
// wenn der Datenträger das Verschieben nicht bestätigt hat
export interface SitzungStand {
  marke?: number;
  angebot: SitzungDatei | null;
  warnung?: string;
}
function sitzungStand(r: SitzungStand | SitzungDatei | null | undefined): SitzungStand {
  if (!r || typeof r !== "object") return { angebot: null };
  if (!("angebot" in r)) return { angebot: r }; // älterer Hauptprozess: die Sicherung selbst
  return { ...(typeof r.marke === "number" && { marke: r.marke }), angebot: r.angebot ?? null, ...(typeof r.warnung === "string" && r.warnung && { warnung: r.warnung }) };
}
// Auto-Updater: eine neuere Version im Update-Ordner (ohne Pfade – der Hauptprozess sucht beim Installieren neu)
export interface UpdateFund {
  version: string; // „0.96“
  ordnerName: string; // „Formwerk 0.96“
  neu: string; // aus NEU.txt bzw. dem Kopf von installieren.sh, „“ wenn nichts da
  summen: boolean; // SHA256SUMS liegt im Ordner (sonst bricht Installieren ab)
  installierbar: boolean; // ersetzbar: per pkexec pacman (/opt/Formwerk) oder als AppImage „Für mich“ (~/.local/opt/Formwerk)
  art?: "pacman" | "nutzer" | "test"; // wie installiert wird (fehlt, wenn nicht installierbar)
  grund?: string; // warum nicht installierbar
}
// Quellordner: gehört dem Hauptprozess (<userData>/updater.json), die Oberfläche zeigt ihn nur
export interface UpdateOrdnerStand {
  ordner: string | null; // null: keiner gewählt – eine Vorgabe gibt es nicht, ohne Ordner wird nicht gesucht
}
export type UpdateAntwort<T> = ({ ok: true } & T) | { ok: false; code: string; text: string };
export type RegalAntwort<T> = { ok: true; wert: T } | { ok: false; code: "datei_existiert" | "nicht_gefunden" | "params" | "zu_gross" | "vergeben" | "paket" | "intern"; text: string };

// ── Schriften (Text zu Objekt) ──
export interface SchriftAchse {
  tag: string; // „wght“, „wdth“, „opsz“ …
  name: string;
  min: number;
  standard: number;
  max: number;
  versteckt?: boolean;
}
// Ein Schnitt einer Schriftdatei (TTC/OTC: mehrere je Datei, `index` zählt ab 0)
export interface SchriftSchnitt {
  name: string; // voller Name, z. B. „DejaVu Sans Bold“ – eindeutig in der Liste
  familie: string;
  stil: string;
  postscript: string;
  pfad: string; // Datei (Browser: „lokal:<PostScript-Name>“)
  index: number;
  format: string; // ttf | otf | ttc | woff | woff2
  umrisse?: string | null; // glyf | CFF | CFF2
  achsen: SchriftAchse[]; // variable Schriften
  eigen?: boolean; // aus dem Heimordner
  groesse?: number; // Byte der Datei (geänderte Datei → neu öffnen)
  zeit?: number; // Änderungszeit der Datei (ms)
}
export interface SchriftListe {
  schriften: SchriftSchnitt[];
  ohneUmrisse: { pfad: string; index: number; name: string; grund: string }[];
  fehler: { pfad: string; grund: string }[];
  ordner: string[];
  dauerMs: number;
  doppelt?: number;
  dateien?: number;
}

// Eine gewählte Import-Datei: Daten oder (Lesefehler im Hauptprozess) ein Fehlertext
export interface ImportGewaehlt {
  name: string;
  pfad: string;
  daten?: Uint8Array;
  fehler?: string;
}

// Gewählte bzw. gelesene Datei; pfad "" im Browser (dort gibt es keinen)
export interface GewaehlteDatei {
  name: string;
  pfad: string;
  daten: Uint8Array;
}

declare global {
  interface Window {
    formwerk?: DesktopBruecke;
  }
}

const AUTOSAVE_SCHLUESSEL = "formwerk.autosave";

// Projektdaten aus projektSchreiben (app/projekt.ts): nur sie bekommen beim Speichern Sicherungskopien – Exporte nicht.
// Die Anzahl setzt der App-Rahmen aus den Einstellungen (Allgemein → Sicherungskopien).
export const projektDaten = new WeakSet<Uint8Array>();
export const speicherOptionen = { sicherungen: 1 };
// Gespeichert, aber die Sicherungskopie der bisherigen Datei ist nicht gelungen (Hauptprozess: sicherungen.cjs): wer
// gespeichert hat, holt den Text einmal ab und meldet ihn hinter „Gespeichert: …“ (werkzeuge/datei.ts)
let speicherWarnung: string | null = null;
export function speicherWarnungNehmen(): string | null {
  const w = speicherWarnung;
  speicherWarnung = null;
  return w;
}

function dateiWaehlen(endungen: string): Promise<File | null> {
  return new Promise((erfuellen) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: endungen });
    input.onchange = () => erfuellen(input.files?.[0] ?? null);
    input.click();
  });
}

// Wie dateiWaehlen, aber ein Abbrechen des Browser-Dialogs liefert null (cancel-Ereignis) statt ewig zu warten
function dateiWaehlenMitAbbruch(accept: string): Promise<File | null> {
  return new Promise((erfuellen) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept });
    input.onchange = () => erfuellen(input.files?.[0] ?? null);
    input.addEventListener("cancel", () => erfuellen(null));
    input.click();
  });
}

export type PluginQuelle = "mitgeliefert" | "nutzer";
export interface PluginEintrag {
  id: string;
  name: string;
  version: string;
  quelle: PluginQuelle;
  aktiv: boolean;
  beschreibung?: string;
  autor?: string;
  hash?: string;
  ungueltig?: string;
}
export interface PluginAngelegt {
  id: string;
  name: string;
  version: string;
  ordner: string;
}
export interface PluginGeaendert {
  id: string;
  fehler?: string;
  neu?: boolean;
}
export interface PluginInstalliert {
  id: string;
  name: string;
  version: string;
  ersetzt: boolean;
  // beim Ersetzen: wohin der bisherige Ordner ging (Papierkorb oder umbenannt im Plugin-Ordner)
  alterStand?: { ort: string; papierkorb: boolean };
}

export interface PlattformMitDateiwahl {
  // Datei mit Endungen („.png“, „.jpg“ …) wählen: Desktop-Dialog mit Filter, im Browser <input type=file>. null = abgebrochen.
  dateiMitEndungenWaehlen(endungen: readonly string[], titel?: string): Promise<GewaehlteDatei | null>;
  // Datei per Pfad lesen (getippt oder ferngesteuert) – nur in der Desktop-App; wirft mit lesbarem Grund
  dateiLesen(pfad: string, endungen: readonly string[]): Promise<GewaehlteDatei>;
}

export const plattform: DesktopBruecke & { istDesktop: boolean } & PlattformMitDateiwahl = {
  get istDesktop() {
    return typeof window !== "undefined" && !!window.formwerk;
  },
  async oeffnen(art) {
    if (window.formwerk) return window.formwerk.oeffnen(art);
    const datei = await dateiWaehlen(art === "projekt" ? ".3mf" : ".step,.stp");
    return datei ? { name: datei.name, pfad: "", daten: new Uint8Array(await datei.arrayBuffer()) } : null;
  },
  async speichern(vorschlag, daten, pfad) {
    const f = typeof window === "undefined" ? undefined : window.formwerk;
    speicherWarnung = null;
    // Schreibfehler (voller Datenträger, keine Rechte) nennt der Hauptprozess in Worten – ohne den Vorspann der Brücke
    if (f?.speichernMitSicherung && projektDaten.has(daten) && speicherOptionen.sicherungen > 0) {
      const r = await f.speichernMitSicherung(vorschlag, daten, pfad, speicherOptionen.sicherungen).catch((e: unknown) => {
        throw ohneVorspann(e);
      });
      if (r === null || typeof r === "string") return r;
      speicherWarnung = r.warnung ?? null;
      return r.pfad;
    }
    if (f)
      return f.speichern(vorschlag, daten, pfad).catch((e: unknown) => {
        throw ohneVorspann(e);
      });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([daten as BlobPart])), download: vorschlag });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return null; // im Browser gibt es keinen Pfad
  },
  async speichernNeu(pfad, daten) {
    const f = typeof window === "undefined" ? undefined : window.formwerk;
    if (!f?.speichernNeu) throw new Error(tr("Sicheres Speichern weiterer Dateien benötigt einen Neustart der App"));
    return f.speichernNeu(pfad, daten);
  },
  async autosaveSchreiben(json) {
    if (window.formwerk) return window.formwerk.autosaveSchreiben(json);
    try {
      localStorage.setItem(AUTOSAVE_SCHLUESSEL, json);
    } catch {
      /* Speicher voll oder gesperrt – Autosave ist nur eine Bequemlichkeit */
    }
  },
  async autosaveLesen() {
    if (window.formwerk) return window.formwerk.autosaveLesen();
    try {
      return localStorage.getItem(AUTOSAVE_SCHLUESSEL);
    } catch {
      return null;
    }
  },
  async slicerFinden(wahl) {
    const f = typeof window === "undefined" ? undefined : window.formwerk;
    return f?.slicerFinden ? f.slicerFinden(wahl) : null;
  },
  async slicerEigenWaehlen() {
    const f = typeof window === "undefined" ? undefined : window.formwerk;
    return f?.slicerEigenWaehlen ? f.slicerEigenWaehlen() : null;
  },
  async slicerOeffnen(name, daten, einstellung) {
    if (window.formwerk) return window.formwerk.slicerOeffnen(name, daten, einstellung);
    await this.speichern(name, daten, null);
    return tr("Download");
  },
  fenster(aktion) {
    window.formwerk?.fenster(aktion);
  },
  async dateiMitEndungenWaehlen(endungen, titel) {
    if (window.formwerk) {
      if (!window.formwerk.dateiWaehlen) throw new Error(tr("Dieses Formwerk-Fenster kann noch keine Bilder wählen – App neu starten"));
      return window.formwerk.dateiWaehlen([...endungen], titel);
    }
    const datei = await dateiWaehlenMitAbbruch(endungen.join(","));
    return datei ? { name: datei.name, pfad: "", daten: new Uint8Array(await datei.arrayBuffer()) } : null;
  },
  async dateiLesen(pfad, endungen) {
    if (!window.formwerk?.dateiLesen) throw new Error(tr("Dateien per Pfad lesen geht nur in der Desktop-App – im Browser über „Bild wählen …“"));
    return window.formwerk.dateiLesen(pfad, [...endungen]);
  },
};

// ── App-Rahmen: Sitzung, Zuletzt, Protokoll, Vollbild, Schließen – im Browser soweit möglich, sonst „nicht da“ ──
// Ohne window (Node-Tests) ist nichts da.
const bruecke = (): DesktopBruecke | undefined => (typeof window === "undefined" ? undefined : window.formwerk);
export const rahmenPlattform = {
  get sitzungMoeglich() {
    return !!bruecke()?.sitzungSchreiben;
  },
  async sitzungSchreiben(daten: Uint8Array, info: string, marke?: number): Promise<void> {
    await bruecke()
      ?.sitzungSchreiben?.(daten, info, marke)
      .catch((e: unknown) => {
        throw ohneVorspann(e);
      });
  },
  async sitzungLesen(): Promise<SitzungStand> {
    return sitzungStand(await bruecke()?.sitzungLesen?.());
  },
  async sitzungLoeschen(marke?: number): Promise<void> {
    await Promise.resolve(bruecke()?.sitzungLoeschen?.(marke)).catch((e: unknown) => {
      throw ohneVorspann(e);
    });
  },
  // Wartende Wiederherstellungen liegen getrennt vom Autosave der laufenden Sitzung (electron/sitzung.cjs)? Ein
  // älterer Hauptprozess kennt nur den einen Ordner – dann darf sitzungLoeschen nicht laufen, solange eine wartet.
  get sitzungGetrennt() {
    return !!bruecke()?.sitzungEntscheiden;
  },
  // Scheitert die Entscheidung, wirft es mit dem Grund in Worten (ohne Vorspann der Brücke) – die Sicherung wartet weiter
  async sitzungEntscheiden(kennung: string, wahl: "wiederherstellen" | "verwerfen"): Promise<SitzungStand> {
    const b = bruecke();
    if (!b?.sitzungEntscheiden) return { angebot: null };
    return sitzungStand(
      await b.sitzungEntscheiden(kennung, wahl).catch((e: unknown) => {
        throw ohneVorspann(e);
      }),
    );
  },
  get zuletztMoeglich() {
    return !!bruecke()?.projektLesenPfad;
  },
  async projektLesenPfad(pfad: string): Promise<GewaehlteDatei> {
    const b = bruecke();
    if (!b?.projektLesenPfad) throw new Error(tr("Projekte per Pfad öffnen geht nur in der Desktop-App"));
    return b.projektLesenPfad(pfad);
  },
  get protokollMoeglich() {
    return !!bruecke()?.protokollOeffnen;
  },
  async protokollOeffnen(): Promise<string> {
    const b = bruecke();
    if (!b?.protokollOeffnen) throw new Error(tr("Das Protokoll gibt es nur in der Desktop-App"));
    return b.protokollOeffnen();
  },
  vollbild() {
    const b = bruecke();
    if (b?.vollbild) return b.vollbild();
    if (typeof document === "undefined") return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  },
  ungespeichertMelden(ja: boolean) {
    bruecke()?.ungespeichertMelden?.(ja);
  },
  beiSchliessenAnfrage(f: () => void) {
    bruecke()?.beiSchliessenAnfrage?.(f);
  },
  schliessenAbgebrochen() {
    bruecke()?.schliessenAbgebrochen?.();
  },
  schliessenBestaetigt() {
    bruecke()?.schliessenBestaetigt?.();
  },
};

// ── Kern-Host und Neuladen (nur Desktop; im Browser und ohne window ist nichts da) ──
export const kernPlattform = {
  get neustartMoeglich() {
    return !!bruecke()?.kernNeustart;
  },
  get eingebautMoeglich() {
    return !!bruecke()?.kernEingebaut;
  },
  neustart(): boolean {
    const b = bruecke();
    if (!b?.kernNeustart) return false;
    b.kernNeustart();
    return true;
  },
  zustandAnfordern() {
    bruecke()?.kernZustandAnfordern?.();
  },
  eingebaut(): boolean {
    const b = bruecke();
    if (!b?.kernEingebaut) return false;
    b.kernEingebaut();
    return true;
  },
  // Ein älterer Hauptprozess kennt das nicht (null); ein Fehler der Brücke zählt ebenso als „nichts zu melden“
  async neuGeladen(): Promise<NeuGeladen | null> {
    const b = bruecke();
    if (!b?.oberflaecheNeuGeladen) return null;
    try {
      const r = await b.oberflaecheNeuGeladen();
      return r && typeof r === "object" && (r.art === "absturz" || r.art === "eingebaut") ? r : null;
    } catch {
      return null;
    }
  },
};

// ── Import aller Formate ─────────────────────────────────────────────────────────────────────────────────────
// Im Browser: <input type=file multiple> mit allen Endungen; OpenSCAD gibt es nur in der Desktop-App.
let scadNummer = 0;
const scadFortschritt = new Map<number, (zeile: string) => void>();
let scadHoerer = false;
// Plugin-Regal: nur in der Desktop-App – null heißt „kein Regal“ (Browser: mitgelieferte aus dem Bündel)
export const pluginPlattform = {
  /** In der Desktop-App? Zellen laufen nur dort (Host app://zelle-<id>/, mitgelieferte gemeinsam auf app://zelle--mitgeliefert/; electron/zelle.cjs). */
  get desktop(): boolean {
    return bruecke() !== undefined;
  },
  get regal():Pick<Required<DesktopBruecke>, "pluginsListe" | "pluginLesen" | "pluginInstallieren" | "pluginSchalten" | "pluginsAus" | "beiPluginPaket" | "pluginsOrdner" | "pluginEntfernen" | "pluginOrdnerZeigen" | "pluginPaketWaehlen" | "beiPluginGeaendert" | "pluginNeu" | "pluginKopieren" | "pluginTeilen" | "pluginCodeZeigen" | "pluginErstwahl" | "pluginErstwahlSetzen"> | null {
    const b = bruecke();
    return b?.pluginsListe && b.pluginLesen && b.pluginInstallieren && b.pluginSchalten && b.pluginsAus && b.beiPluginPaket && b.pluginsOrdner && b.pluginEntfernen && b.pluginOrdnerZeigen && b.pluginPaketWaehlen && b.beiPluginGeaendert && b.pluginNeu && b.pluginKopieren && b.pluginTeilen && b.pluginCodeZeigen && b.pluginErstwahl && b.pluginErstwahlSetzen ? (b as Required<DesktopBruecke>) : null;
  },
};

export const importPlattform = {
  async waehlen(filter: { name: string; endungen: readonly string[] }[]): Promise<ImportGewaehlt[] | null> {
    const b = bruecke();
    if (b) {
      if (!b.importWaehlen) throw new Error(tr("Dieses Formwerk-Fenster kennt den neuen Import noch nicht – App neu starten"));
      return b.importWaehlen(filter.map((f) => ({ name: f.name, endungen: [...f.endungen] })));
    }
    if (typeof document === "undefined") return null;
    const dateien = await new Promise<File[] | null>((erfuellen) => {
      const input = Object.assign(document.createElement("input"), { type: "file", multiple: true, accept: (filter[0]?.endungen ?? []).join(",") });
      input.onchange = () => erfuellen(input.files ? [...input.files] : null);
      input.addEventListener("cancel", () => erfuellen(null));
      input.click();
    });
    if (!dateien?.length) return null;
    return Promise.all(dateien.map(async (f) => ({ name: f.name, pfad: "", daten: new Uint8Array(await f.arrayBuffer()) })));
  },
  pfadVon(datei: File): string {
    try {
      return bruecke()?.pfadVonDatei?.(datei) ?? "";
    } catch {
      return "";
    }
  },
  get openscadMoeglich() {
    return !!bruecke()?.openscadRendern;
  },
  // Rendert über den Hauptprozess; signal bricht den OpenSCAD-Prozess ab
  async openscadRendern(auftrag: { pfad?: string; text?: string; zeitlimitMs?: number }, o: { signal?: AbortSignal; fortschritt?: (zeile: string) => void } = {}) {
    const b = bruecke();
    if (!b?.openscadRendern) throw Object.assign(new Error(tr("OpenSCAD-Dateien lassen sich nur in der Desktop-App importieren")), { code: "nicht_unterstuetzt" });
    const id = ++scadNummer;
    if (!scadHoerer && b.beiOpenscadFortschritt) {
      scadHoerer = true;
      b.beiOpenscadFortschritt((i, zeile) => scadFortschritt.get(i)?.(zeile));
    }
    if (o.fortschritt) scadFortschritt.set(id, o.fortschritt);
    const ab = () => b.openscadAbbrechen?.(id);
    o.signal?.addEventListener("abort", ab, { once: true });
    try {
      return await b.openscadRendern(id, auftrag);
    } catch (e) {
      // „Error invoking remote method 'openscad-rendern': Error: [code] Text“ → Text mit code
      const roh = e instanceof Error ? e.message : String(e);
      const m = /\[(\w+)\]\s*([\s\S]*)$/.exec(roh);
      throw Object.assign(new Error(m ? m[2] : roh.replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, "")), { code: m ? m[1] : "geometrie_fehlgeschlagen" });
    } finally {
      o.signal?.removeEventListener("abort", ab);
      scadFortschritt.delete(id);
    }
  },
};

// ── Schriften (Text zu Objekt) ────────────────────────────────────────────────────────────────────────────────
// Desktop: Hauptprozess (electron/schriften.cjs). Browser: Local Font Access (queryLocalFonts, Chrome; fragt einmal
// nach der Erlaubnis), sonst nur eigene Dateien. Ohne window (Node-Tests) ist nichts da.
interface LokaleSchrift {
  postscriptName: string;
  fullName: string;
  family: string;
  style: string;
  blob(): Promise<Blob>;
}
const lokaleSchriften = new Map<string, LokaleSchrift>();
// „Error invoking remote method 'schrift-lesen': FernFehler: Datei … existiert nicht“ → „Datei … existiert nicht“
const ipcFehler = (e: unknown) => new Error((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']*':\s*(\w*Error:\s*|\w*Fehler:\s*)?/, ""));
// Nur Fehler, die über die Brücke kamen, verlieren ihren Vorspann – alle anderen bleiben, wie sie sind
const ohneVorspann = (e: unknown): unknown => (e instanceof Error && e.message.startsWith("Error invoking remote method ") ? ipcFehler(e) : e);
export const schriftPlattform = {
  get systemMoeglich() {
    const b = bruecke();
    if (b) return !!b.schriftenListe;
    return typeof window !== "undefined" && typeof (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts === "function";
  },
  // null: keine Systemschriften erreichbar (älteres Preload, Browser ohne Erlaubnis)
  async liste(): Promise<SchriftListe | null> {
    const b = bruecke();
    if (b)
      return b.schriftenListe
        ? b.schriftenListe().catch((e: unknown) => {
            throw ipcFehler(e);
          })
        : null;
    if (typeof window === "undefined") return null;
    const abfrage = (window as unknown as { queryLocalFonts?: () => Promise<LokaleSchrift[]> }).queryLocalFonts;
    if (typeof abfrage !== "function") return null;
    const t0 = performance.now();
    let roh: LokaleSchrift[];
    try {
      roh = await abfrage.call(window);
    } catch {
      return null; // Erlaubnis verweigert
    }
    lokaleSchriften.clear();
    const schriften: SchriftSchnitt[] = [];
    for (const f of roh) {
      if (lokaleSchriften.has(f.postscriptName)) continue;
      lokaleSchriften.set(f.postscriptName, f);
      schriften.push({ name: f.fullName, familie: f.family, stil: f.style, postscript: f.postscriptName, pfad: `lokal:${f.postscriptName}`, index: 0, format: "lokal", achsen: [] });
    }
    return { schriften, ohneUmrisse: [], fehler: [], ordner: [], dauerMs: performance.now() - t0 };
  },
  async lesen(pfad: string): Promise<Uint8Array> {
    if (pfad.startsWith("lokal:")) {
      const f = lokaleSchriften.get(pfad.slice(6));
      if (!f) throw new Error(tr("Diese Schrift ist im Browser nicht mehr freigegeben – Liste neu einlesen"));
      return new Uint8Array(await (await f.blob()).arrayBuffer());
    }
    const b = bruecke();
    if (!b?.schriftLesen) throw new Error(b ? tr("Dieses Formwerk-Fenster kennt Schriften noch nicht – App neu starten") : tr("Schriftdateien per Pfad gehen nur in der Desktop-App"));
    return b.schriftLesen(pfad).catch((e: unknown) => {
      throw ipcFehler(e);
    });
  },
  async waehlen(): Promise<GewaehlteDatei | null> {
    const b = bruecke();
    if (b) {
      if (!b.schriftWaehlen) throw new Error(tr("Dieses Formwerk-Fenster kennt Schriften noch nicht – App neu starten"));
      return b.schriftWaehlen();
    }
    if (typeof document === "undefined") return null;
    const datei = await dateiWaehlenMitAbbruch(".ttf,.otf,.ttc,.otc,.woff,.woff2");
    return datei ? { name: datei.name, pfad: "", daten: new Uint8Array(await datei.arrayBuffer()) } : null;
  },
};

// ── Auto-Updater (0.96) ─────────────────────────────────────────────────────────────────────────────────────
// Nur in der Desktop-App; im Browser und in Node-Tests ist nichts da (moeglich = false).
export const updatePlattform = {
  get moeglich() {
    return !!bruecke()?.updateSuchen;
  },
  async stand(): Promise<UpdateAntwort<UpdateOrdnerStand>> {
    const b = bruecke();
    if (!b?.updateStand) return { ok: false, code: "nicht_da", text: tr("Updates gibt es nur in der Desktop-App") };
    return b.updateStand();
  },
  async ordnerWaehlen(): Promise<UpdateAntwort<UpdateOrdnerStand & { abgebrochen?: boolean }>> {
    const b = bruecke();
    if (!b?.updateOrdnerWaehlen) return { ok: false, code: "nicht_da", text: tr("Updates gibt es nur in der Desktop-App") };
    return b.updateOrdnerWaehlen();
  },
  // Zurücksetzen: kein Ordner mehr – danach sucht Formwerk nicht, bis wieder einer gewählt ist
  async ordnerZuruecksetzen(): Promise<UpdateAntwort<UpdateOrdnerStand>> {
    const b = bruecke();
    if (!b?.updateOrdnerStandard) return { ok: false, code: "nicht_da", text: tr("Updates gibt es nur in der Desktop-App") };
    return b.updateOrdnerStandard();
  },
  async suchen(): Promise<UpdateAntwort<{ jetzige: string; ordner: string; fund: UpdateFund | null }>> {
    const b = bruecke();
    if (!b?.updateSuchen) return { ok: false, code: "nicht_da", text: tr("Updates gibt es nur in der Desktop-App") };
    return b.updateSuchen();
  },
  async installieren(f: UpdateFund): Promise<UpdateAntwort<{ version: string }>> {
    const b = bruecke();
    if (!b?.updateInstallieren) return { ok: false, code: "nicht_da", text: tr("Updates gibt es nur in der Desktop-App") };
    return b.updateInstallieren(f.version, f.ordnerName);
  },
  async ordnerZeigen(f: UpdateFund): Promise<UpdateAntwort<object>> {
    const b = bruecke();
    if (!b?.updateOrdnerZeigen) return { ok: false, code: "nicht_da", text: tr("Nur in der Desktop-App") };
    return b.updateOrdnerZeigen(f.version, f.ordnerName);
  },
  async neustarten(): Promise<void> {
    await bruecke()?.updateNeustart?.();
  },
};
