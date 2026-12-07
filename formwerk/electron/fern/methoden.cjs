// Fern-Vertrag, Hauptprozess-Seite: Methoden-Allowlist (Ort, Schlange, Zeitlimits, Dateipfade), Fehlercodes und
// Grenzen. Reines CommonJS ohne Electron – Server, Kleber (fernsteuerung.cjs), CLI und MCP lesen dieselbe Tabelle.
// Version 3 (druckerfrei, neutrale Namen auf der Leitung; v2 benannte zwei Live-Felder nach einer Person) wird nur additiv
// erweitert (wie Kern-Protokoll v2): neue Methoden und Codes ja, Umnummerieren nie – jede andere Änderung hebt die Nummer;
// ein Client mit anderer Nummer wird bei hallo abgewiesen (Code version); neue optionale Params an bestehenden Methoden nur mit einem Eintrag in FAEHIGKEITEN.
"use strict";

const FERN_PROTOKOLL = 3;
// „methode.param“ je neuem optionalem Param ab 2.0 – gleich FAEHIGKEITEN in src/fern/protokoll.ts (hallo, Sidecar)
const FAEHIGKEITEN = Object.freeze([
  "szene.lesen.seit",
  "szene.lesen.name",
  "verlauf.rueckgaengig.bis",
  "verlauf.wiederholen.bis",
  "befehl.ausfuehren.warteBisFrei",
  "befehl.ausfuehren.pruefen",
  "befehl.ausfuehren.parameter",
  "befehl.ausfuehren.rollen",
  "stapel.ausfuehren.geometrie",
  "befehl.ausfuehren.name",
  "befehl.ausfuehren.als",
  "befehl.ausfuehren.vorgaben",
  "befehle.liste.passend",
  "befehle.liste.schema",

  "rezept.anlegen.ausdruck",
  "befehl.ausfuehren.rezept",
  "erzeuger.setzen.pruefen",
  "erzeuger.setzen.trotzdem",
  "erzeuger.setzen.json",
  "datei.importieren.flach",
  "datei.importieren.bildAls",
  "export.datei.umfang",
  "export.datei.jeObjekt",
  // Lesen und Prüfbilder (0.8.7)
  "objekt.info.ids",
  "objekt.info.schema",
  "objekt.info.fangpunkte",
  "teile.suchen.topologie",
  "ansicht.bild.pruefbild",
  "meldungen.lesen.filter",
  // Live-Modus (0.8.8)
  "befehl.ausfuehren.notiz",
  "erzeuger.setzen.notiz",
  "teile.suchen.elemente", // 0.9: Skizzenelemente als Teile
  // 0.9.1: Wahl im Chat – die App führt die Übergabe aus wie aus der Leiste
  "live.uebergabe.wahl",
  "teile.suchen.regeln", // 0.9.2: Bedingungen/Maße suchen, parameter für messen.mass und skizze.getrieben
  "objekt.aendern.darstellung", // 1.1: Hüllkörper zeigen (große Baugruppen)
  "objekt.aendern.werkstoff", // 1.4: Werkstoff direkt setzen/entfernen
  "export.datei.zeichnung", // 1.4: Technische 2D-Zeichnung (PDF/SVG/DXF + Schnitt A–A)
]);

const MiB = 1024 * 1024;
const GRENZEN = Object.freeze({
  zeileBytes: 64 * MiB, // eine Anfrage-Zeile; große Daten gehen als Dateipfad, nicht inline
  antwortBytes: 64 * MiB,
  offenJeVerbindung: 32, // wartend + laufend; mehr ist fast sicher ein Client in einer Schleife
  verbindungen: 8,
  dateiLesenBytes: 512 * MiB,
  // Rückstau je Verbindung: liest ein Client seine Antworten nicht, wird er ab hier getrennt
  ausgabeBytes: 256 * MiB,
  // Nach Abbruch/Zeitlimit hält ein Schlangen-Aufruf seinen Platz (und seine Antwort), bis die Ausführung endet –
  // höchstens so lange, damit eine hängende Oberfläche die Schlange nicht für immer blockiert. Clients warten
  // deshalb bis zu zeitlimitMs + nachlaufMs auf die Antwort eines ändernden Aufrufs.
  nachlaufMs: 5000,
});

// JSON-RPC-Fehler: `code` ist die Nummer, `data.code` das Klartext-Kürzel (für Menschen und LLMs lesbar)
const FEHLER = Object.freeze({
  // JSON-RPC 2.0
  parse: -32700, // kein gültiges JSON
  anfrage: -32600, // Hülle falsch (jsonrpc, id, method), Stapel, doppelte offene id
  methode_unbekannt: -32601, // nicht in der Allowlist (auch _intern.*) oder in dieser Instanz nicht eingerichtet
  params: -32602, // Parameter falsch (Hauptprozess: Form/_meta; Oberfläche: zod mit data.probleme)
  intern: -32603, // unerwartete Ausnahme; der Stack steht nur im Protokoll
  // eigene (Server-Bereich -32000 … -32099)
  kein_fenster: -32001, // keine Oberfläche 2.0 verbunden (Fenster zu, v0.1 geladen, Port fehlt)
  belegt: -32002, // Nutzer-Befehl läuft, offener Fernbefehl eines anderen Clients, Socket schon in Benutzung
  // Beide vom Transport mit data.ausgang: "abgebrochen" = nichts übernommen (nie gestartet, lesend oder Abbruch
  // bestätigt) · "unbekannt" = nicht bestätigt, vor dem Wiederholen Szene/stand lesen. Übernimmt die Oberfläche
  // trotz Abbruch, kommt stattdessen das normale Ergebnis.
  zeitlimit: -32003, // data.ms, data.inSchlange (nie gestartet)
  abgebrochen: -32004, // data.durch: client · nutzer · neuer_befehl · zeitlimit · ende
  befehl_unbekannt: -32005,
  nicht_gebaut: -32006, // Befehl im Katalog, noch ohne Ausführung
  antwort_passt_nicht: -32007, // data.index, data.grund, data.anforderung – Befehl abgebrochen, nichts geändert
  antworten_fehlen: -32008, // data.verbraucht, data.anforderung – Befehl abgebrochen, nichts geändert
  befehl_fehler: -32009, // Befehl warf; data.text, data.kernCode?, data.index
  pfad_unzulaessig: -32010, // relativ ohne cwd, Endung, Ordner fehlt, Symlink/Gerät, gesperrter Ort
  datei_existiert: -32011, // Überschreiben nur mit ueberschreiben:true
  nicht_gefunden: -32012, // Objekt-Id, Tag, Region, Handle, zu lesende Datei
  kern_fehler: -32013, // data.kernCode = FehlerCode aus Protokoll v2
  stand_veraltet: -32014, // erwarteterStand passt nicht; data.stand
  verboten: -32015, // Methode/Befehl gesperrt; data.stattdessen
  zu_gross: -32016, // Zeile, Antwort oder Datei über der Grenze; data.grenze
  ungespeichert: -32017, // würde Ungespeichertes verwerfen → verwerfen:true
  oberflaeche_neu_geladen: -32018, // Port während des Aufrufs geschlossen
  ueberlastet: -32019, // zu viele offene Aufrufe oder Verbindungen; data.grenze
  nicht_bereit: -32020, // Oberfläche da, aber Kern startet noch; data.hinweis
  // seit Fern-Protokoll 2
  pausiert: -32021, // der Nutzer hat den Client angehalten (Live-Leiste)
  gestoppt: -32022, // der Nutzer hat den Client gestoppt
  stapel_fehler: -32023, // data.index, zurueckgesetzt, angewendet, nichtGelaufen
  mehrdeutig: -32024, // data.kandidaten
  // seit Fern-Protokoll 3
  version: -32025, // hallo: der Client spricht eine andere Protokollnummer (data.protokoll, data.erwartet, data.app, data.hinweis)
});
const KUERZEL_ZU = new Map(Object.entries(FEHLER).map(([k, n]) => [n, k]));

// Gründe am AbortSignal (signal.reason) – dieselben Wörter wie AbbruchGrund im Befehls-Rahmen
const ABBRUCH = Object.freeze({ client: "client", zeitlimit: "zeitlimit" });

class FernFehler extends Error {
  constructor(kuerzel, text, daten) {
    super(text);
    this.name = "FernFehler";
    this.kuerzel = Object.hasOwn(FEHLER, kuerzel) ? kuerzel : "intern";
    this.daten = daten;
  }
  get nummer() {
    return FEHLER[this.kuerzel];
  }
}

// Ohne instanceof: Fehler aus anderem Kontext (z. B. vom Kleber nachgebaut) zählen ebenso
function istFernFehler(e) {
  return !!e && typeof e === "object" && typeof e.kuerzel === "string" && Object.hasOwn(FEHLER, e.kuerzel);
}

// Ausnahme → JSON-RPC-error-Objekt. Fremde Ausnahmen werden „intern“, ihr Stack bleibt draußen.
function fehlerObjekt(e) {
  if (istFernFehler(e)) {
    const daten = e.daten && typeof e.daten === "object" && !Array.isArray(e.daten) ? e.daten : e.daten === undefined ? {} : { wert: e.daten };
    return { code: FEHLER[e.kuerzel], message: String(e.message || e.kuerzel), data: { ...daten, code: e.kuerzel } };
  }
  const text = e instanceof Error ? e.message : String(e);
  return { code: FEHLER.intern, message: `Interner Fehler: ${text}`, data: { code: "intern" } };
}

// Gegenstück für Clients: error-Objekt einer Antwort → FernFehler (Kürzel aus data.code, sonst aus der Nummer)
function fehlerAusAntwort(error) {
  const kuerzel = typeof error?.data?.code === "string" && Object.hasOwn(FEHLER, error.data.code) ? error.data.code : (KUERZEL_ZU.get(error?.code) ?? "intern");
  const { code: _code, ...daten } = error?.data && typeof error.data === "object" ? error.data : {};
  return new FernFehler(kuerzel, String(error?.message ?? kuerzel), daten);
}

// ── Allowlist ────────────────────────────────────────────────────────────────────────────────────────────
// ziel     "main": Hauptprozess (eingebaut oder vom Kleber über mainMethoden) · "renderer": an die Oberfläche
// schlange true: ändernd → globale FIFO-Schlange über alle Verbindungen; false: lesend, läuft sofort
// zeitlimitMs / maxZeitlimitMs: Standard und Obergrenze für params._meta.zeitlimitMs
// datei    Pfad-Parameter, den der Server vor dem Ausführen mit pfade.cjs prüft und durch den geprüften,
//          absoluten Pfad ersetzt (zweck → erlaubte Endungen, art lesen|schreiben, pflicht)
// Umfang Fern-Protokoll 2, additiv erweitert: Objekt, Verlauf, Stapel, Ereignisse, Projekt; Messen, Anzeige, Log;
// Live-Modus (live.*), Rezepte (rezept.*). Was nicht in der Tabelle steht, antwortet mit methode_unbekannt.
const s = 1000;
const eintrag = (ziel, schlange, zeitlimitMs, maxZeitlimitMs, datei) =>
  Object.freeze({ ziel, schlange, zeitlimitMs, maxZeitlimitMs, ...(datei ? { datei: Object.freeze(datei) } : {}) });

const METHODEN = Object.freeze({
  // System (Hauptprozess, eingebaut)
  "hallo": eintrag("main", false, 5 * s, 30 * s),
  "status": eintrag("main", false, 5 * s, 30 * s),
  // App und Fenster (Kleber): beenden in der Schlange, Fenster frei
  "app.beenden": eintrag("main", true, 10 * s, 30 * s),
  "fenster.setzen": eintrag("main", false, 5 * s, 30 * s),
  // Szene, Befehle, Verlauf (Oberfläche)
  "szene.lesen": eintrag("renderer", false, 15 * s, 60 * s),
  "objekt.info": eintrag("renderer", false, 15 * s, 60 * s),
  "teile.suchen": eintrag("renderer", false, 10 * s, 30 * s), // v2: lesend
  "auswahl.setzen": eintrag("renderer", true, 10 * s, 30 * s),
  "befehle.liste": eintrag("renderer", false, 15 * s, 60 * s),
  "befehl.ausfuehren": eintrag("renderer", true, 120 * s, 600 * s),
  "befehl.antworten": eintrag("renderer", true, 120 * s, 600 * s),
  "befehl.anforderung": eintrag("renderer", false, 15 * s, 60 * s),
  // frei, weil es einen wartenden oder laufenden Fernbefehl beenden muss, der die Schlange hält
  "befehl.abbrechen": eintrag("renderer", false, 10 * s, 30 * s),
  "verlauf.lesen": eintrag("renderer", false, 15 * s, 60 * s),
  "verlauf.springen": eintrag("renderer", true, 10 * s, 30 * s),
  "verlauf.rueckgaengig": eintrag("renderer", true, 10 * s, 30 * s),
  "verlauf.wiederholen": eintrag("renderer", true, 10 * s, 30 * s),
  // Projekt und Dateien: Pfad und Datei-E/A im Hauptprozess, Bytes aus der Oberfläche
  "projekt.neu": eintrag("renderer", true, 10 * s, 30 * s),
  "projekt.oeffnen": eintrag("main", true, 300 * s, 900 * s, { param: "pfad", zweck: "projekt", art: "lesen", pflicht: true }),
  "projekt.speichern": eintrag("main", true, 300 * s, 900 * s, { param: "pfad", zweck: "projekt", art: "schreiben", pflicht: false }),
  "export.datei": eintrag("main", true, 300 * s, 900 * s, { param: "pfad", zweck: "export", art: "schreiben", pflicht: true }),
  "datei.importieren": eintrag("main", true, 300 * s, 900 * s, { param: "pfad", zweck: "import", art: "lesen", pflicht: true }),
  // Bild: Pixel aus der Oberfläche (oder capturePage), Datei schreibt der Hauptprozess
  "ansicht.bild": eintrag("main", true, 30 * s, 120 * s, { param: "pfad", zweck: "bild", art: "schreiben", pflicht: false }),
  "ansicht.kamera": eintrag("renderer", true, 10 * s, 30 * s),
  "meldungen.lesen": eintrag("renderer", false, 15 * s, 60 * s),
  // Erzeuger – Ausführung in der Oberfläche
  "erzeuger.schema": eintrag("renderer", false, 15 * s, 60 * s),
  "erzeuger.anlegen": eintrag("renderer", true, 120 * s, 600 * s),
  "erzeuger.setzen": eintrag("renderer", true, 120 * s, 600 * s),
  // Objekt, Verlauf, Stapel, Ereignisse, Projekt
  "objekt.aendern": eintrag("renderer", true, 30 * s, 120 * s),
  "verlauf.liste": eintrag("renderer", false, 15 * s, 60 * s),
  "verlauf.marke": eintrag("renderer", true, 10 * s, 30 * s),
  "verlauf.zuruecksetzen": eintrag("renderer", true, 10 * s, 30 * s),
  "stapel.ausfuehren": eintrag("renderer", true, 600 * s, 900 * s),
  // Rezepte – Ausführung in der Oberfläche, das Regal liest sie über den Preload (Nutzerordner)
  "rezept.anlegen": eintrag("renderer", true, 300 * s, 900 * s),
  "rezept.aufnehmen": eintrag("renderer", true, 10 * s, 30 * s),
  "rezept.beenden": eintrag("renderer", true, 120 * s, 600 * s),
  "rezept.lesen": eintrag("renderer", false, 15 * s, 60 * s),
  "rezept.setzen": eintrag("renderer", true, 300 * s, 900 * s),
  "rezept.aendern": eintrag("renderer", true, 300 * s, 900 * s),
  "rezept.loeschen": eintrag("renderer", true, 30 * s, 120 * s),
  "rezept.ablegen": eintrag("renderer", true, 30 * s, 120 * s),
  "rezept.regal": eintrag("renderer", false, 15 * s, 60 * s),
  // Long-Poll, frei: die Oberfläche hält den Aufruf bis zum Ereignis (höchstens 60 s)
  "ereignisse.warten": eintrag("renderer", false, 65 * s, 90 * s),
  "projekt.einfuegen": eintrag("main", true, 300 * s, 900 * s, { param: "pfad", zweck: "projekt", art: "lesen", pflicht: true }),
  "projekt.zuletzt": eintrag("renderer", false, 10 * s, 30 * s),
  "projekt.wiederherstellen": eintrag("renderer", true, 300 * s, 900 * s),
  // Messen (lesend, frei), Anzeige in der sichtbaren Ansicht (Schlange wie die Kamera), Logdatei (Kleber)
  "messen": eintrag("renderer", false, 60 * s, 300 * s),
  "ansicht.anzeige": eintrag("renderer", true, 10 * s, 30 * s),
  "protokoll.lesen": eintrag("main", false, 5 * s, 30 * s),
  // Live-Modus – frei, sie wirken nur auf die Anzeige (uebergabe wartet bis 120 s auf die Wahl in der Leiste)
  "live.lesen": eintrag("renderer", false, 10 * s, 30 * s),
  "live.setzen": eintrag("renderer", false, 10 * s, 30 * s),
  "live.auftrag": eintrag("renderer", false, 10 * s, 30 * s),
  "live.freigeben": eintrag("renderer", false, 120 * s, 300 * s), // wartet auf das Ja in der Leiste
  "live.uebergabe": eintrag("renderer", false, 130 * s, 150 * s, { param: "pfad", zweck: "projekt", art: "lesen", pflicht: true }),
  // 1.1: Kollisionen ganzer Szenen (lesend und frei)
  "kollisionen.pruefen": eintrag("renderer", false, 120 * s, 600 * s),
  // 1.4 Voll-CAD: Globale Parameter & Baugruppen (Komponenten, Gelenke, Stückliste)
  "parameter.lesen": eintrag("renderer", false, 15 * s, 60 * s),
  "parameter.setzen": eintrag("renderer", true, 60 * s, 300 * s),
  "parameter.entfernen": eintrag("renderer", true, 30 * s, 120 * s),
  "baugruppe.lesen": eintrag("renderer", false, 30 * s, 120 * s),
});

// Nur echte Einträge – „toString“, „__proto__“ oder „_intern.*“ fallen durch
function methodeEintrag(name) {
  return typeof name === "string" && Object.hasOwn(METHODEN, name) ? METHODEN[name] : null;
}

module.exports = { ABBRUCH, FAEHIGKEITEN, FEHLER, FERN_PROTOKOLL, FernFehler, GRENZEN, METHODEN, fehlerAusAntwort, fehlerObjekt, istFernFehler, methodeEintrag };
