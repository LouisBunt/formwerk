// Datei- und Fensterzugriff: über das Electron-Preload, im reinen Browser mit Ersatzlösungen.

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
  // Datei mit Endungen wählen bzw. per Pfad lesen (Bild-Relief, W2-8). Der Hauptprozess erlaubt nur Bild-Endungen
  // (electron/main.cjs LESE_ENDUNGEN), begrenzt die Größe und prüft Pfade wie die Fernsteuerung. Optional: ein älteres
  // Preload kennt sie nicht.
  dateiWaehlen?(endungen: string[], titel?: string): Promise<GewaehlteDatei | null>;
  dateiLesen?(pfad: string, endungen: string[]): Promise<GewaehlteDatei>;
  // ── App-Rahmen (F0-4), optional wie oben ──
  // Autosave der Oberfläche 2.0 in den Sitzungsordner (userData/autosave): Projekt-3MF + Angaben; bleibt nach einem
  // Absturz liegen und wird beim nächsten Start angeboten, ein sauberes Beenden räumt ihn weg
  sitzungSchreiben?(daten: Uint8Array, info: string): Promise<void>;
  sitzungLesen?(): Promise<{ daten: Uint8Array; info: string } | null>;
  sitzungLoeschen?(): Promise<void>;
  // Zuletzt geöffnetes Projekt per Pfad lesen (nur .3mf)
  projektLesenPfad?(pfad: string): Promise<GewaehlteDatei>;
  // Projekt aus der Befehlszeile (`formwerk teil.3mf`, Doppelklick): beim Start einmal abholen; später (zweiter Start
  // bei laufender App) kommt es als Ereignis. Der Hauptprozess hat den Pfad schon geprüft.
  startprojektHolen?(): Promise<Startprojekt | null>;
  beiProjektOeffnen?(f: (r: Startprojekt) => void): void;
  // Projekt speichern mit Sicherungskopien („name (Sicherung 1).3mf“ …) der bisherigen Datei
  speichernMitSicherung?(vorschlag: string, daten: Uint8Array, pfad: string | null, sicherungen: number): Promise<string | null>;
  protokollOeffnen?(): Promise<string>;
  vollbild?(): void;
  // Ungespeichert-Stand für die Nachfrage beim Schließen; der Hauptprozess fragt dann über schliessenAnfrage
  ungespeichertMelden?(ja: boolean): void;
  beiSchliessenAnfrage?(f: () => void): void;
  schliessenBestaetigt?(): void;
  // ── Import aller Formate (F0-2), optional wie oben ──
  // Dateiwahl mit Filtergruppen, mehrere Dateien; je Datei Daten oder ein Lesefehler (zu groß, kein Zugriff)
  importWaehlen?(filter: { name: string; endungen: readonly string[] }[]): Promise<ImportGewaehlt[] | null>;
  // Pfad einer abgelegten Datei (Ziehen und Ablegen); "" ohne Pfad
  pfadVonDatei?(datei: File): string;
  // .scad mit dem installierten OpenSCAD rendern (Hauptprozess, electron/openscad.cjs); Abbruch und Fortschritt per id
  openscadRendern?(id: number, auftrag: { pfad?: string; text?: string; zeitlimitMs?: number }): Promise<{ daten: Uint8Array; format: "stl" | "svg"; meldungen: string[] }>;
  openscadAbbrechen?(id: number): void;
  beiOpenscadFortschritt?(f: (id: number, zeile: string) => void): void;
  // ── Schriften (Text zu Objekt, W3-3), optional wie oben ──
  // Alle Schriften der Systemordner (electron/schriften.cjs), bei jedem Aufruf neu eingelesen (neu installierte
  // Schriften ohne Neustart); Bytes einer Schrift aus der Liste bzw. einer eigenen Datei (Pfad); Datei wählen
  schriftenListe?(): Promise<SchriftListe>;
  schriftLesen?(pfad: string): Promise<Uint8Array>;
  schriftWaehlen?(): Promise<GewaehlteDatei | null>;
  // ── Rezept-Regal (F12 F5), optional wie oben: Dateien im Nutzerordner, siehe electron/rezepte-regal.cjs ──
  regalListe?(): Promise<RegalAntwort<{ id: string; name: string; parameter: string[]; quelle?: { client: string; datum: string }; ungueltig?: string }[]>>;
  regalLesen?(id: string): Promise<RegalAntwort<string>>;
  regalSchreiben?(id: string, text: string, ueberschreiben: boolean): Promise<RegalAntwort<undefined>>;
  // ── Auto-Updater (0.96), optional wie oben: electron/updater.cjs ──
  updateStand?(): Promise<UpdateAntwort<UpdateOrdnerStand>>;
  updateOrdnerWaehlen?(): Promise<UpdateAntwort<UpdateOrdnerStand & { abgebrochen?: boolean }>>;
  updateOrdnerStandard?(): Promise<UpdateAntwort<UpdateOrdnerStand>>;
  updateSuchen?(): Promise<UpdateAntwort<{ jetzige: string; ordner: string; fund: UpdateFund | null }>>;
  updateInstallieren?(version: string, ordnerName: string): Promise<UpdateAntwort<{ version: string }>>;
  updateOrdnerZeigen?(version: string, ordnerName: string): Promise<UpdateAntwort<object>>;
  updateNeustart?(): Promise<UpdateAntwort<object>>;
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
  ordner: string;
  standard: boolean; // Vorgabe ~/Archiv/Software/Formwerk-Builds
}
export type UpdateAntwort<T> = ({ ok: true } & T) | { ok: false; code: string; text: string };
export type RegalAntwort<T> = { ok: true; wert: T } | { ok: false; code: "datei_existiert" | "nicht_gefunden" | "params" | "zu_gross" | "intern"; text: string };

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
    if (f?.speichernMitSicherung && projektDaten.has(daten) && speicherOptionen.sicherungen > 0) return f.speichernMitSicherung(vorschlag, daten, pfad, speicherOptionen.sicherungen);
    if (f) return f.speichern(vorschlag, daten, pfad);
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([daten as BlobPart])), download: vorschlag });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return null; // im Browser gibt es keinen Pfad
  },
  async speichernNeu(pfad, daten) {
    const f = typeof window === "undefined" ? undefined : window.formwerk;
    if (!f?.speichernNeu) throw new Error("Sicheres Speichern weiterer Dateien benötigt einen Neustart der App");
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
    return "Download";
  },
  fenster(aktion) {
    window.formwerk?.fenster(aktion);
  },
  async dateiMitEndungenWaehlen(endungen, titel) {
    if (window.formwerk) {
      if (!window.formwerk.dateiWaehlen) throw new Error("Dieses Formwerk-Fenster kann noch keine Bilder wählen – App neu starten");
      return window.formwerk.dateiWaehlen([...endungen], titel);
    }
    const datei = await dateiWaehlenMitAbbruch(endungen.join(","));
    return datei ? { name: datei.name, pfad: "", daten: new Uint8Array(await datei.arrayBuffer()) } : null;
  },
  async dateiLesen(pfad, endungen) {
    if (!window.formwerk?.dateiLesen) throw new Error("Dateien per Pfad lesen geht nur in der Desktop-App – im Browser über „Bild wählen …“");
    return window.formwerk.dateiLesen(pfad, [...endungen]);
  },
};

// ── App-Rahmen (F0-4): Sitzung, Zuletzt, Protokoll, Vollbild, Schließen – im Browser soweit möglich, sonst „nicht da“ ──
// Ohne window (Node-Tests) ist nichts da.
const bruecke = (): DesktopBruecke | undefined => (typeof window === "undefined" ? undefined : window.formwerk);
export const rahmenPlattform = {
  get sitzungMoeglich() {
    return !!bruecke()?.sitzungSchreiben;
  },
  async sitzungSchreiben(daten: Uint8Array, info: string): Promise<void> {
    await bruecke()?.sitzungSchreiben?.(daten, info);
  },
  async sitzungLesen(): Promise<{ daten: Uint8Array; info: string } | null> {
    return (await bruecke()?.sitzungLesen?.()) ?? null;
  },
  async sitzungLoeschen(): Promise<void> {
    await bruecke()?.sitzungLoeschen?.();
  },
  get zuletztMoeglich() {
    return !!bruecke()?.projektLesenPfad;
  },
  async projektLesenPfad(pfad: string): Promise<GewaehlteDatei> {
    const b = bruecke();
    if (!b?.projektLesenPfad) throw new Error("Projekte per Pfad öffnen geht nur in der Desktop-App");
    return b.projektLesenPfad(pfad);
  },
  get protokollMoeglich() {
    return !!bruecke()?.protokollOeffnen;
  },
  async protokollOeffnen(): Promise<string> {
    const b = bruecke();
    if (!b?.protokollOeffnen) throw new Error("Das Protokoll gibt es nur in der Desktop-App");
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
  schliessenBestaetigt() {
    bruecke()?.schliessenBestaetigt?.();
  },
};

// ── Import aller Formate (F0-2) ─────────────────────────────────────────────────────────────────────────────
// Im Browser: <input type=file multiple> mit allen Endungen; OpenSCAD gibt es nur in der Desktop-App.
let scadNummer = 0;
const scadFortschritt = new Map<number, (zeile: string) => void>();
let scadHoerer = false;
export const importPlattform = {
  async waehlen(filter: { name: string; endungen: readonly string[] }[]): Promise<ImportGewaehlt[] | null> {
    const b = bruecke();
    if (b) {
      if (!b.importWaehlen) throw new Error("Dieses Formwerk-Fenster kennt den neuen Import noch nicht – App neu starten");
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
    if (!b?.openscadRendern) throw Object.assign(new Error("OpenSCAD-Dateien lassen sich nur in der Desktop-App importieren"), { code: "nicht_unterstuetzt" });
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

// ── Schriften (Text zu Objekt, W3-3) ──────────────────────────────────────────────────────────────────────────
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
      if (!f) throw new Error("Diese Schrift ist im Browser nicht mehr freigegeben – Liste neu einlesen");
      return new Uint8Array(await (await f.blob()).arrayBuffer());
    }
    const b = bruecke();
    if (!b?.schriftLesen) throw new Error(b ? "Dieses Formwerk-Fenster kennt Schriften noch nicht – App neu starten" : "Schriftdateien per Pfad gehen nur in der Desktop-App");
    return b.schriftLesen(pfad).catch((e: unknown) => {
      throw ipcFehler(e);
    });
  },
  async waehlen(): Promise<GewaehlteDatei | null> {
    const b = bruecke();
    if (b) {
      if (!b.schriftWaehlen) throw new Error("Dieses Formwerk-Fenster kennt Schriften noch nicht – App neu starten");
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
    if (!b?.updateStand) return { ok: false, code: "nicht_da", text: "Updates gibt es nur in der Desktop-App" };
    return b.updateStand();
  },
  async ordnerWaehlen(): Promise<UpdateAntwort<UpdateOrdnerStand & { abgebrochen?: boolean }>> {
    const b = bruecke();
    if (!b?.updateOrdnerWaehlen) return { ok: false, code: "nicht_da", text: "Updates gibt es nur in der Desktop-App" };
    return b.updateOrdnerWaehlen();
  },
  async ordnerStandard(): Promise<UpdateAntwort<UpdateOrdnerStand>> {
    const b = bruecke();
    if (!b?.updateOrdnerStandard) return { ok: false, code: "nicht_da", text: "Updates gibt es nur in der Desktop-App" };
    return b.updateOrdnerStandard();
  },
  async suchen(): Promise<UpdateAntwort<{ jetzige: string; ordner: string; fund: UpdateFund | null }>> {
    const b = bruecke();
    if (!b?.updateSuchen) return { ok: false, code: "nicht_da", text: "Updates gibt es nur in der Desktop-App" };
    return b.updateSuchen();
  },
  async installieren(f: UpdateFund): Promise<UpdateAntwort<{ version: string }>> {
    const b = bruecke();
    if (!b?.updateInstallieren) return { ok: false, code: "nicht_da", text: "Updates gibt es nur in der Desktop-App" };
    return b.updateInstallieren(f.version, f.ordnerName);
  },
  async ordnerZeigen(f: UpdateFund): Promise<UpdateAntwort<object>> {
    const b = bruecke();
    if (!b?.updateOrdnerZeigen) return { ok: false, code: "nicht_da", text: "Nur in der Desktop-App" };
    return b.updateOrdnerZeigen(f.version, f.ordnerName);
  },
  async neustarten(): Promise<void> {
    await bruecke()?.updateNeustart?.();
  },
};
