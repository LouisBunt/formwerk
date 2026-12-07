// Versionsabgleich MCP ⇄ App – rein, ohne Verbindung: Welche Werkzeuge braucht welche Methoden, welche
// sind bei dieser App sichtbar, welcher Hinweis gehört dazu, und welche optionalen Params darf der MCP schicken
// (hallo.faehigkeiten). Der MCP (mcp.ts) liest dafür das Sidecar beim Start und hallo nach jedem Verbinden.

import { FERN_PROTOKOLL, FILTER_NEU, METHODEN, PRUEFBILD_SCHLUESSEL, type FernSidecar, type Hallo } from "./protokoll.ts";

// Werkzeug → Methoden, die es zwingend braucht. Fehlt eine in der App, verschwindet das Werkzeug aus der
// Liste. Methoden, die nur einzelne Aktionen brauchen (formwerk_app beenden/fenster, formwerk_export als PNG), prüft
// das Werkzeug beim Aufruf. Die Liste nennt alle Werkzeuge, auch geplante (die gebauten: docs/fernsteuerung.md,
// „MCP-Werkzeuge“); noch nicht gebaute stehen in AUSSTEHEND (ihre Methoden fehlen auch in METHODEN – ein Test hält
// beides gleich).
export const WERKZEUG_METHODEN: Readonly<Record<string, readonly string[]>> = Object.freeze({
  formwerk_app: [],
  formwerk_status: ["status"],
  formwerk_hilfe: [],
  formwerk_befehle: ["befehle.liste"],
  formwerk_szene: ["szene.lesen"],
  formwerk_objekt_info: ["objekt.info"],
  formwerk_teile_suchen: ["teile.suchen"],
  formwerk_messen: ["messen"],
  formwerk_kollisionen: ["kollisionen.pruefen"], // 1.1
  formwerk_bild: ["ansicht.bild"],
  formwerk_meldungen: ["meldungen.lesen"],
  formwerk_warten: ["ereignisse.warten"],
  formwerk_befehl: ["befehl.ausfuehren"],
  formwerk_befehl_antworten: ["befehl.antworten", "befehl.anforderung", "befehl.abbrechen"],
  formwerk_stapel: ["stapel.ausfuehren"],
  formwerk_objekt: ["objekt.aendern"],
  formwerk_auswahl: ["auswahl.setzen"],
  formwerk_erzeuger: ["erzeuger.setzen"],
  formwerk_rezept: ["rezept.anlegen"],
  formwerk_verlauf: ["verlauf.lesen", "verlauf.rueckgaengig", "verlauf.wiederholen"],
  formwerk_projekt: ["projekt.neu", "projekt.oeffnen", "projekt.speichern"],
  formwerk_import: ["datei.importieren"],
  formwerk_export: ["export.datei"],
  formwerk_ansicht: ["ansicht.kamera"],
  formwerk_einstellungen: ["einstellungen.lesen"],
  formwerk_live: ["live.lesen"],
  formwerk_parameter: ["parameter.lesen", "parameter.setzen", "parameter.entfernen"],
  formwerk_baugruppe: ["baugruppe.lesen", "befehl.ausfuehren"],
});

// Steht noch aus: formwerk_einstellungen (kommt mit einstellungen.*); formwerk_live und formwerk_rezept gibt es schon
export const AUSSTEHEND: ReadonlySet<string> = new Set(["formwerk_einstellungen"]);

// Werkzeuge, die bei einer App mit Protokoll 1 noch arbeiten (alle anderen: Fehler „version“)
export const OHNE_VERSION: ReadonlySet<string> = new Set(["formwerk_app", "formwerk_status", "formwerk_hilfe"]);

// Neue optionale Params an bestehenden Methoden (ab 2.0): nur, wenn die App die Fähigkeit meldet. nurAusgabe: lässt
// der MCP bei älteren Apps mit Vermerk weg; jeder andere Param bricht vor jeder Änderung mit „version“ ab.
export interface FaehigkeitParam {
  methode: string;
  param: string;
  faehigkeit: string; // „methode.param“ (mehrere Params können eine Fähigkeit teilen)
  nurAusgabe: boolean;
  wenn?: (wert: unknown) => boolean; // nur diese Werte brauchen die Fähigkeit (z. B. eine neue Form eines alten Params)
}
const f = (methode: string, param: string, nurAusgabe = false, faehigkeit = `${methode}.${param}`, wenn?: (wert: unknown) => boolean): FaehigkeitParam => ({ methode, param, faehigkeit, nurAusgabe, ...(wenn && { wenn }) });
// Schritte (Stapel, Rezept) mit einem Objekt-Schritt, der die Darstellung setzt (auch null = normal)
const mitDarstellung = (v: unknown) => Array.isArray(v) && v.some((s) => !!s && typeof s === "object" && "objekt" in s && !!s.objekt && typeof s.objekt === "object" && "darstellung" in s.objekt);
// 0.8.7: alle ändern, was die App tut – bei einer älteren App bricht der MCP mit „version“ ab, bevor etwas
// geschieht. feinheit meldet erst eine App, deren Export die Feinheit kennt.
export const FAEHIGKEIT_PARAMS: readonly FaehigkeitParam[] = Object.freeze([
  f("szene.lesen", "seit"),
  f("szene.lesen", "name"),
  f("verlauf.rueckgaengig", "bis"),
  f("verlauf.wiederholen", "bis"),
  f("befehl.ausfuehren", "warteBisFrei"),
  f("befehl.ausfuehren", "pruefen"),
  f("datei.importieren", "achse", false, "datei.importieren.flach", (v) => v === "flach"),
  f("datei.importieren", "bildAls"),
  f("erzeuger.setzen", "pruefen"),
  f("erzeuger.setzen", "trotzdem"),
  f("erzeuger.setzen", "parameter", false, "erzeuger.setzen.json", (v) => Object.values(v as Record<string, unknown>).some((x) => typeof x === "object" && x !== null)),
  f("befehl.ausfuehren", "parameter"),
  f("befehl.ausfuehren", "antworten", false, "befehl.ausfuehren.rollen", (v) => Array.isArray(v) && v.some((a) => typeof a === "string" && /^@[^|]+\|[^|]+\|[^0-9]/.test(a))),
  f("stapel.ausfuehren", "schritte", false, "stapel.ausfuehren.geometrie", (v) => Array.isArray(v) && v.some((s) => s.parameter !== undefined || s.erzeuger?.ablage !== undefined)),
  f("befehl.ausfuehren", "name"),
  f("befehl.ausfuehren", "als"),
  f("befehl.ausfuehren", "vorgaben"),
  f("befehl.ausfuehren", "rezept"),
  f("stapel.ausfuehren", "schritte", false, "befehl.ausfuehren.rezept", (v) => Array.isArray(v) && v.some((s) => s?.rezept !== undefined)),
  f("befehle.liste", "passend"),
  f("befehle.liste", "detail", false, "befehle.liste.schema", (v) => v === "schema"),

  f("export.datei", "umfang"),
  f("export.datei", "jeObjekt"),
  f("export.datei", "feinheit"),
  // 0.8.7, Lesen und Prüfbild
  f("objekt.info", "ids"),
  f("objekt.info", "schema"),
  f("objekt.info", "fangpunkte", false, "objekt.info.fangpunkte", (w) => typeof w === "object" && w !== null),
  ...PRUEFBILD_SCHLUESSEL.map((k) => f("ansicht.bild", k, false, "ansicht.bild.pruefbild")),
  f("meldungen.lesen", "filter"),
  // 0.8.8, Live-Modus: Erklärung für die Schrittleiste – eine reine Anzeige-Option
  f("befehl.ausfuehren", "notiz", true),
  f("erzeuger.setzen", "notiz", true),
  f("live.uebergabe", "wahl"),
  // 1.1: Hüllkörper zeigen – direkt, als Stapelschritt {objekt} und in den Schritten eines Rezepts (anlegen, ändern;
  // rezept.setzen hat keine Schritte – dort stand der Eintrag früher wirkungslos, rezept.aendern fehlte)
  f("objekt.aendern", "darstellung"),
  f("objekt.aendern", "werkstoff"),
  f("export.datei", "zeichnung"),
  ...["stapel.ausfuehren", "rezept.anlegen", "rezept.aendern"].map((m) => f(m, "schritte", false, "objekt.aendern.darstellung", mitDarstellung)),
]);

// Die Abfragen nach Topologie, Rollen … stecken in jedem TeilFilter und als {objekt, rolle} in jedem Teilbezug –
// in Auswahl, Befehl, Stapel, Messen, Bild. Nutzt ein Aufruf sie, braucht die App „teile.suchen.topologie“.
export const FAEHIGKEIT_TOPOLOGIE = "teile.suchen.topologie";
export function nutztTopologie(x: unknown, tiefe = 0): boolean {
  if (tiefe > 12 || !x || typeof x !== "object") return false;
  if (Array.isArray(x)) return x.some((y) => nutztTopologie(y, tiefe + 1));
  const o = x as Record<string, unknown>;
  if (typeof o.objekt === "string" && "rolle" in o && !("art" in o)) return true; // {objekt, rolle}
  for (const [k, v] of Object.entries(o)) {
    if (k === "filter" && v && typeof v === "object" && Object.keys(v).some((s) => FILTER_NEU.includes(s))) return true;
    if (nutztTopologie(v, tiefe + 1)) return true;
  }
  return false;
}

// Skizzenelemente ({…, art: "element"}) in Teilbezügen, teile.suchen und Antworten – nur an Apps ab 0.9
export const FAEHIGKEIT_ELEMENTE = "teile.suchen.elemente";
export function nutztElemente(x: unknown, tiefe = 0): boolean {
  if (tiefe > 12 || !x || typeof x !== "object") return false;
  if (Array.isArray(x)) return x.some((y) => nutztElemente(y, tiefe + 1));
  const o = x as Record<string, unknown>;
  if (o.art === "element") return true;
  return Object.values(o).some((v) => nutztElemente(v, tiefe + 1));
}

// Bedingungen/Maße einer Skizze suchen (filter typ bedingung/mass, regel) und parameter für messen.mass bzw.
// skizze.getrieben – nur an Apps ab 0.9.x
export const FAEHIGKEIT_REGELN = "teile.suchen.regeln";
const REGEL_BEFEHLE = new Set(["messen.mass", "skizze.getrieben"]);
export function nutztRegeln(x: unknown, tiefe = 0): boolean {
  if (tiefe > 12 || !x || typeof x !== "object") return false;
  if (Array.isArray(x)) return x.some((y) => nutztRegeln(y, tiefe + 1));
  const o = x as Record<string, unknown>;
  if ("regel" in o || o.typ === "bedingung" || o.typ === "mass") return true;
  if ("parameter" in o && (REGEL_BEFEHLE.has(o.id as string) || REGEL_BEFEHLE.has(o.befehl as string))) return true; // Befehl bzw. Stapelschritt
  if ((o.id === "messen.abstand" || o.befehl === "messen.abstand") && (o.auswahl as { teile?: unknown[] } | undefined)?.teile?.length) return true; // ältere Apps messen nur Punkte
  return Object.values(o).some((v) => nutztRegeln(v, tiefe + 1));
}

// Welche Methode heißt in welchem Werkzeug – für Hinweise wie „stattdessen formwerk_export“
export function werkzeugFuer(methode: string): string | undefined {
  for (const [w, m] of Object.entries(WERKZEUG_METHODEN)) if (m.includes(methode)) return w;
  if (methode === "app.beenden" || methode === "fenster.setzen") return "formwerk_app";
  return undefined;
}

// Sichtbare Werkzeuge bei diesen Methoden der App (null: unbekannt – keine App, altes Sidecar → alle)
export function sichtbar(werkzeuge: readonly string[], methoden: readonly string[] | null | undefined): Set<string> {
  if (!methoden) return new Set(werkzeuge);
  const da = new Set(methoden);
  return new Set(werkzeuge.filter((w) => (WERKZEUG_METHODEN[w] ?? []).every((m) => da.has(m))));
}

// Methoden aus dem Sidecar – nur ab Protokoll 2 (ein v1-Sidecar kennt das Feld nicht: dann alles zeigen)
export function sidecarMethoden(sc: Pick<FernSidecar, "protokoll" | "methoden"> | null): string[] | null {
  if (!sc || typeof sc.protokoll !== "number" || sc.protokoll < 2 || !Array.isArray(sc.methoden)) return null;
  return sc.methoden.filter((m): m is string => typeof m === "string");
}

// Semver grob (Zahlenteile, Vorabversion zählt kleiner): <0 a älter, 0 gleich, >0 a neuer
export function versionVergleich(a: string, b: string): number {
  const teile = (v: string) => {
    const [kern = "", vor] = v.split("-", 2);
    return { n: kern.split(".").map((x) => Number.parseInt(x, 10) || 0), vor: vor !== undefined };
  };
  const x = teile(a);
  const y = teile(b);
  for (let i = 0; i < Math.max(x.n.length, y.n.length); i++) {
    const d = (x.n[i] ?? 0) - (y.n[i] ?? 0);
    if (d) return d;
  }
  return x.vor === y.vor ? 0 : x.vor ? -1 : 1;
}

export interface Abgleich {
  alt: boolean; // App spricht ein älteres Protokoll: nur status/app/hilfe
  fehlend: string[]; // Werkzeuge, die diese App (noch) nicht kann
  hinweis: string | null;
}

// Vergleicht hallo der App mit diesem MCP: fehlende Werkzeuge, App zu alt (Protokoll) oder neuer als der MCP
export function abgleichen(hallo: Pick<Hallo, "version" | "protokoll" | "methoden">, mcpVersion: string, werkzeuge: readonly string[]): Abgleich {
  if (hallo.protokoll < FERN_PROTOKOLL) {
    return { alt: true, fehlend: [], hinweis: `Formwerk ${hallo.version} spricht Fern-Protokoll ${hallo.protokoll}, diese Brücke ${FERN_PROTOKOLL} – App und Brücke auf denselben Stand bringen (Formwerk neu starten; installiert ist ${mcpVersion})` };
  }
  const da = sichtbar(werkzeuge, hallo.methoden);
  const fehlend = werkzeuge.filter((w) => !da.has(w));
  const unbekannt = hallo.methoden.filter((m) => !Object.hasOwn(METHODEN, m));
  if (fehlend.length) return { alt: false, fehlend, hinweis: `Formwerk ${hallo.version}, MCP ${mcpVersion} – ${fehlend.length} Werkzeug${fehlend.length === 1 ? "" : "e"} fehl${fehlend.length === 1 ? "t" : "en"} (${fehlend.join(", ")}): Formwerk neu starten` };
  if (hallo.protokoll > FERN_PROTOKOLL || unbekannt.length || versionVergleich(hallo.version, mcpVersion) > 0) {
    return { alt: false, fehlend: [], hinweis: `MCP ${mcpVersion} älter als Formwerk ${hallo.version} – Sitzung neu verbinden (/mcp)` };
  }
  return { alt: false, fehlend: [], hinweis: null };
}

// Params für eine App ohne diese Fähigkeiten anpassen: reine Ausgabe-Optionen weglassen (mit Vermerk), alles andere
// → Fehlertext (der Aufrufer bricht mit „version“ ab, bevor etwas geändert wird)
export function paramsFuerApp(
  methode: string,
  params: Record<string, unknown>,
  faehigkeiten: readonly string[] | undefined,
  tabelle: readonly FaehigkeitParam[] = FAEHIGKEIT_PARAMS,
): { params: Record<string, unknown>; vermerke: string[]; fehlt?: string } {
  const da = new Set(faehigkeiten ?? []);
  const aus = { ...params };
  const vermerke: string[] = [];
  if (!da.has(FAEHIGKEIT_TOPOLOGIE) && nutztTopologie(params)) return { params, vermerke, fehlt: FAEHIGKEIT_TOPOLOGIE };
  if (!da.has(FAEHIGKEIT_ELEMENTE) && nutztElemente(params)) return { params, vermerke, fehlt: FAEHIGKEIT_ELEMENTE };
  if (!da.has(FAEHIGKEIT_REGELN) && nutztRegeln(params)) return { params, vermerke, fehlt: FAEHIGKEIT_REGELN };
  for (const f of tabelle) {
    if (f.methode !== methode || !(f.param in aus) || da.has(f.faehigkeit) || (f.wenn && !f.wenn(aus[f.param]))) continue;
    if (!f.nurAusgabe) return { params, vermerke, fehlt: f.faehigkeit };
    delete aus[f.param];
    vermerke.push(`${f.param} weggelassen – diese Formwerk-Version kennt es noch nicht`);
  }
  return { params: aus, vermerke };
}
