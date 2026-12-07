// Ausgabe der Fernsteuerung für Menschen und Modelle – rein, ohne Oberfläche und ohne Node-Ein/Aus:
// CLI und MCP teilen sich Zahlenformat, Kopfzeilen, Fehler in drei Teilen und die harte Größengrenze.
//
// - Textzeilen: Dezimalkomma, nie Tausendertrenner („1092 mm²“, nicht „1.092“); JSON bleibt bei Zahlen.
// - Kopfzeile (Zeile 1) ≤ 160 Zeichen: was geschah, in Worten.
// - Fehler: Kopf, genau EIN nächster Schritt („→ …“), kompaktes JSON.
// - Grenze: zu große Antworten kürzt kappen() an der längsten Liste – nie halbes JSON, mit „weiter mit ab: n“.

import type { AnforderungKurz, BefehlKurz, ObjektKurz } from "./ergebnisse.ts";

export const KOPF_MAX = 160;
export const HARTE_GRENZE = 24 * 1024; // Zeichen Text je Antwort

// ── Zahlen ───────────────────────────────────────────────────────────────────────────────────────────────

// Dezimalkomma, höchstens `stellen` Nachkommastellen, ohne Tausendertrenner und ohne „-0“
export function zahlText(n: number, stellen = 3): string {
  if (!Number.isFinite(n)) return String(n);
  const f = 10 ** stellen;
  const x = Math.round(n * f) / f + 0;
  return String(x).replace(".", ",");
}

export const masseText = (min: readonly number[], max: readonly number[]) => [0, 1, 2].map((i) => zahlText(max[i]! - min[i]!)).join(" × ");

const zitat = (t: string) => `„${t}“`;
export const kuerzen = (t: string, max = KOPF_MAX) => (t.length <= max ? t : `${t.slice(0, max - 1)}…`);

// Ein Objekt der Kurzform in Worten: „Quader 1“ 60 × 40 × 5 mm, 12000 mm³
export function objektText(o: ObjektKurz | string): string {
  if (typeof o === "string") return o;
  const teile = [zitat(o.name)];
  if (o.min && o.max) teile.push(`${masseText(o.min, o.max)} mm`);
  if (o.volumen !== undefined) teile.push(`${zahlText(o.volumen, 1)} mm³`);
  return teile.join(" ");
}

// ── Kopfzeilen ───────────────────────────────────────────────────────────────────────────────────────────

function befehlKopf(r: BefehlKurz): string {
  if (r.status === "wartet") return `wartet · ${r.befehl}: ${r.anforderung?.hinweis ?? "offene Frage"} · Stand ${r.stand}`;
  const datei = typeof r.pfad === "string" ? `${r.pfad.split(/[\\/]/).pop()} importiert` : undefined;
  // Stapel: „ok · Stapel „Halter“ · 7 Schritte · …“, Probelauf ausdrücklich
  const stapel = r.befehl === "stapel" ? `Stapel ${zitat(r.schritt ?? "")} · ${String(r.schritte ?? "?")} Schritte` : undefined;
  const teile = [`${r.probelauf ? "Probelauf" : "ok"} · ${stapel ?? r.schritt ?? datei ?? r.befehl}`];
  const neu = r.neu.length;
  const geaendert = r.geaendert.length;
  if (neu === 1 && !geaendert) teile.push(`neu ${objektText(r.neu[0]!)}`);
  else if (geaendert === 1 && !neu) teile.push(`geändert ${objektText(r.geaendert[0]!)}`);
  else {
    const z = [neu && `${neu} neu`, geaendert && `${geaendert} geändert`, r.entfernt.length && `${r.entfernt.length} entfernt`].filter(Boolean);
    teile.push(z.length ? z.join(", ") : "nichts geändert");
  }
  if (r.meldung) teile.push(r.meldung);
  if (r.warnungen?.length) teile.push(`${r.warnungen.length} Warnung(en)`);
  teile.push(`Stand ${r.stand}`);
  return teile.join(" · ");
}

// Zeile 1 einer Antwort (kurz oder voll) – leer, wenn die Form unbekannt ist (andere App-Version)
export function kopfzeile(methode: string, e: unknown): string {
  try {
    return kuerzen(kopfRoh(methode, e as Record<string, unknown>));
  } catch {
    return "";
  }
}

// Rezepte: „ok · Rezept „Handyhalter“ angelegt · 1 Teil · Stand n“
function rezeptKopf(methode: string, e: Record<string, unknown>): string {
  const r = e.rezept as { name?: string } | undefined;
  const name = r?.name ? zitat(r.name) : "";
  const objekte = (e.objekte as (ObjektKurz | string)[] | undefined) ?? [];
  const stand = typeof e.stand === "number" ? ` · Stand ${e.stand}` : "";
  const probe = e.probelauf ? "Probelauf" : "ok";
  const warn = Array.isArray(e.warnungen) && e.warnungen.length ? ` · ${e.warnungen.length} Warnung(en)` : "";
  switch (methode) {
    case "rezept.lesen": {
      if (Array.isArray(e.rezepte)) return `${typeof e.anzahl === "number" ? e.anzahl : e.rezepte.length} Rezept(e): ${(e.rezepte as { name: string }[]).slice(0, 5).map((x) => zitat(x.name)).join(", ")}${e.rezepte.length > 5 ? " …" : ""}${stand}`;
      return `Rezept ${name}${e.werte ? `: ${Object.entries(e.werte as Record<string, number>).slice(0, 5).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}${stand}`;
    }
    case "rezept.regal":
      return `Regal: ${typeof e.anzahl === "number" ? e.anzahl : Array.isArray(e.rezepte) ? e.rezepte.length : 0} Rezept(e)${stand}`;
    case "rezept.aufnehmen":
      return `ok · Aufnahme ${zitat(String((e.aufnahme as { name?: string } | undefined)?.name ?? ""))} läuft – Befehle dieses Clients werden aufgezeichnet${stand}`;
    case "rezept.loeschen":
      return `ok · Rezept ${name} gelöscht · ${String(e.flach ?? 0)} Teil(e) flach${stand}`;
    case "rezept.ablegen":
      return `ok · Rezept ${name} im Regal${stand}`;
    case "rezept.beenden":
      return e.verworfen ? `ok · Aufnahme verworfen${stand}` : `${probe} · Rezept ${name} gespeichert · ${objekte.length === 1 ? objektText(objekte[0]!) : `${objekte.length} Teile`}${warn}${stand}`;
    case "rezept.setzen":
      return e.unveraendert ? `ok · Rezept ${name} unverändert${stand}` : `${probe} · Rezept ${name}: ${String(e.geaendert ?? "neu abgespielt")}${objekte.length === 1 ? ` · ${objektText(objekte[0]!)}` : ""}${warn}${stand}`;
    default: // anlegen, aendern
      return `${probe} · Rezept ${name} ${methode === "rezept.aendern" ? "geändert" : "angelegt"}${objekte.length ? ` · ${objekte.length === 1 ? objektText(objekte[0]!) : `${objekte.length} Teile`}` : ""}${warn}${stand}`;
  }
}

function kopfRoh(methode: string, e: Record<string, unknown>): string {
  if (methode.startsWith("rezept.")) return rezeptKopf(methode, e);
  if (e && e.ok === true && Array.isArray(e.neu)) return befehlKopf(e as unknown as BefehlKurz);
  switch (methode) {
    case "szene.lesen": {
      if (typeof e.seit === "number" && Array.isArray(e.neu)) {
        // mit seit: nur die Änderungen und wer
        const n = (k: string) => (e[k] as unknown[]).length;
        const wer = [...new Set(((e.schritte as { quelle: string }[]) ?? []).map((x) => (x.quelle === "nutzer" ? "Nutzer" : "Fern")))];
        return `Seit Stand ${e.seit}: ${n("neu")} neu, ${n("geaendert")} geändert, ${n("entfernt")} entfernt${wer.length ? ` (${wer.join(", ")})` : ""} · Stand ${e.stand}`;
      }
      const objekte = (e.objekte as ObjektKurz[]) ?? [];
      const projekt = e.projekt as { name: string; ungespeichert?: boolean };
      const anzahl = typeof e.anzahl === "number" ? e.anzahl : objekte.length;
      const seite = objekte.length < anzahl ? ` (${objekte.length} gezeigt${e.weiter ? `, weiter mit ab: ${(e.weiter as { ab: number }).ab}` : ""})` : "";
      return `Szene ${zitat(projekt.name)}${projekt.ungespeichert ? " (ungespeichert)" : ""} · ${anzahl} Objekte${seite} · Stand ${e.stand}`;
    }
    case "objekt.info": {
      if (Array.isArray(e.objekte)) {
        // ids: mehrere
        const l = e.objekte as (ObjektKurz & { objekt?: { name: string } })[];
        return `${l.length} Objekte: ${l.slice(0, 4).map((o) => (o.objekt ? zitat(o.objekt.name) : objektText(o))).join(" · ")}${l.length > 4 ? " …" : ""}${typeof e.stand === "number" ? ` · Stand ${e.stand}` : ""}`;
      }
      if ("objekt" in e) {
        const o = e.objekt as { name: string; art: string };
        const g = e.geometrie as { min: number[]; max: number[]; volumen: number } | null;
        return `${zitat(o.name)} ${o.art}${g ? ` ${masseText(g.min, g.max)} mm, ${zahlText(g.volumen, 1)} mm³` : ""}`;
      }
      const o = e as unknown as ObjektKurz & { anzahl?: { flaechen: number; kanten: number }; gueltig?: boolean; stand: number; dreiecke?: number; dicht?: boolean; offeneKanten?: number };
      const netz = o.dreiecke !== undefined ? ` · ${o.dreiecke} Dreiecke, ${o.dicht ? "dicht" : `offen (${o.offeneKanten ?? "?"} offene Kanten)`}` : "";
      // Skizze – Status wie die Statusleiste, Zahl der Elemente
      const sk = (e as { skizze?: { text: string; anzahl: { elemente: number }; konflikte?: unknown[] } }).skizze;
      const skizze = sk ? ` · ${sk.anzahl.elemente} Elemente, ${sk.text}${sk.konflikte?.length ? ` · ${sk.konflikte.length} Konflikt${sk.konflikte.length === 1 ? "" : "e"}` : ""}` : "";
      return `${objektText(o)} · ${o.art}${o.anzahl ? ` · ${o.anzahl.flaechen} Flächen, ${o.anzahl.kanten} Kanten` : ""}${netz}${skizze}${o.gueltig === false ? " · UNGÜLTIG" : ""} · Stand ${o.stand}`;
    }
    case "teile.suchen": {
      const art = e.art === "kante" ? "Kanten" : e.art === "element" ? "Skizzenelemente" : "Flächen";
      const teile = (e.teile as { objekt: string; tags: number[] }[]) ?? [];
      const tags = teile.map((t) => `${teile.length > 1 ? `${t.objekt}: ` : ""}${t.tags.join(" ")}`).join(" · ");
      return `${e.anzahl} ${art}${teile.length === 1 ? ` an ${teile[0]!.objekt}` : ""}: ${tags || "–"}${e.mehr ? " …" : ""} · Stand ${e.stand}`;
    }
    case "befehle.liste": {
      if (e.gruppen) return `${e.anzahl} Befehle in ${Object.keys(e.gruppen as object).length} Gruppen`;
      const b = (e.befehle as { id: string }[]) ?? [];
      return `${b.length}${e.mehr ? ` von ${e.anzahl}` : ""} Befehle: ${b.map((x) => x.id).join(", ")}`;
    }
    case "auswahl.setzen": {
      const a = e.auswahl as { objekte: string[]; teile: unknown[] };
      return `Auswahl: ${a.objekte.length} Objekte, ${a.teile.length} Teile · Stand ${e.stand}`;
    }
    case "verlauf.lesen":
    case "verlauf.rueckgaengig":
    case "verlauf.wiederholen": {
      const kopf = typeof e.ausgefuehrt === "number" ? `${e.ausgefuehrt} Schritt(e) ${methode === "verlauf.wiederholen" ? "wiederholt" : "rückgängig"} · ` : "";
      return `${kopf}Rückgängig: ${e.zurueck ?? "–"} · Wiederholen: ${e.vor ?? "–"} · Stand ${e.stand}`;
    }
    case "projekt.neu":
    case "projekt.oeffnen": {
      const p = e.projekt as { name: string; pfad: string | null };
      return `Projekt ${zitat(p.name)}${p.pfad ? ` (${p.pfad})` : ""}${typeof e.objekte === "number" ? ` · ${e.objekte} Objekte` : ""} · Stand ${e.stand}`;
    }
    case "projekt.speichern":
      return `Gespeichert: ${e.pfad} (${groesse(e.bytes as number)}, ${e.objekte} Objekte)`;
    case "export.datei": {
      const k = (e.koerper as string[]) ?? [];
      const d = (e.dateien as string[] | undefined) ?? [];
      return `${String(e.format).toUpperCase()} → ${d.length > 1 ? `${d.length} Dateien wie ${e.pfad}` : e.pfad} (${groesse(e.bytes as number)}, ${k.length} Teil(e))${e.flach ? " · flach gelegt" : ""}`;
    }
    case "ansicht.bild": {
      const k = e.kamera as { ansicht?: string } | null | undefined;
      // „PNG 640×480 · ortho vorne · 0,21 mm/px“ – je Kachel Ansicht und Maßstab
      const ka = (e.kacheln as { ansicht?: string; projektion?: string; mmProPixel?: number }[] | undefined) ?? [];
      const kacheln = ka.length ? ` · ${ka[0]!.projektion ?? ""} ${ka.map((x) => `${x.ansicht ?? "Kamera"}${typeof x.mmProPixel === "number" ? ` ${zahlText(x.mmProPixel, 3)} mm/px` : ""}`).join(", ")}` : k?.ansicht ? ` · ${k.ansicht}` : "";
      return `PNG ${e.breite}×${e.hoehe}, ${groesse(e.bytes as number)}${e.pfad ? ` → ${e.pfad}` : ""}${kacheln}`;
    }
    // ── Messen und Meldungen ──
    case "messen":
      return messenKopf(e);
    // ── 1.1 ──
    case "kollisionen.pruefen":
      return kollisionenKopf(e);
    case "ansicht.anzeige": {
      const w = (e.warnungen as string[] | undefined) ?? [];
      return `Ansicht: ${e.projektion}, Raster ${e.raster ? "an" : "aus"}${typeof e.hervorgehoben === "number" ? ` · ${e.hervorgehoben} hervorgehoben` : ""}${w.length ? ` · ${w.length} Hinweis(e)` : ""}`;
    }
    case "protokoll.lesen":
      return `${(e.zeilen as unknown[]).length} Zeile(n) aus ${e.datei}${e.mehr ? " (ältere weggelassen)" : ""}`;
    case "ansicht.kamera": {
      const p = e.position as number[];
      const z = e.ziel as number[];
      return `Kamera ${e.ansicht ? `${e.ansicht} · ` : ""}von ${p.map((x) => zahlText(x, 1)).join("; ")} auf ${z.map((x) => zahlText(x, 1)).join("; ")}`;
    }
    case "meldungen.lesen":
      return `${(e.meldungen as unknown[]).length} Meldung(en), letzte Nr. ${e.letzte}`;
    // ── Verlauf, Stapel, Ereignisse ──
    case "verlauf.liste": {
      const s0 = (e.schritte as { name: string; index: number }[]) ?? [];
      const jetzt = s0.find((x) => x.index === e.aktuell);
      return `Verlauf: ${s0.length}${e.mehr ? "+" : ""} Schritte${jetzt ? ` · jetzt „${jetzt.name}“` : ""} · Stand ${e.stand}`;
    }
    case "verlauf.marke":
      return `Marke ${e.marke} gesetzt · Stand ${e.stand}`;
    case "verlauf.zuruecksetzen":
      return `Zurück zur Marke · Rückgängig: ${e.zurueck ?? "–"} · Stand ${e.stand}`;
    case "ereignisse.warten": {
      const l = (e.ereignisse as { art: string; text?: string }[]) ?? [];
      return l.length ? `${l.length} Ereignis(se): ${l.slice(-3).map((x) => x.text ?? x.art).join(" · ")}${e.mehr ? " …" : ""} · letzte ${e.letzte}` : `Nichts Neues · letzte ${e.letzte} · Stand ${e.stand}`;
    }
    case "projekt.zuletzt": {
      const l = (e.projekte as { name: string }[]) ?? [];
      return `${l.length} zuletzt geöffnet${l.length ? `: ${l.slice(0, 5).map((x) => zitat(x.name)).join(", ")}` : ""}`;
    }
    case "projekt.wiederherstellen": {
      const p = e.projekt as { name: string };
      return e.verworfen ? "Sicherung verworfen" : `Wiederhergestellt: ${zitat(p.name)} · ${e.objekte} Objekte (ungespeichert) · Stand ${e.stand}`;
    }
    case "befehl.anforderung": {
      const a = e.anforderung as { hinweis: string } | null;
      const b = e.befehl as { name: string; quelle: string } | null;
      return a ? `Offene Frage${b ? ` (${b.name}, ${b.quelle})` : ""}: ${a.hinweis}` : b ? `Befehl läuft: ${b.name} (${b.quelle})` : "Kein Befehl läuft";
    }
    case "befehl.abbrechen": {
      const b = e.befehl as { name: string } | null;
      return e.abgebrochen ? `Abgebrochen: ${b?.name ?? "?"}` : b ? `Nicht abgebrochen – ${b.name} gehört dem Nutzer` : "Kein Fernbefehl offen";
    }
    case "parameter.lesen": {
      const v = (e.variablen as { name: string; wert?: number }[]) ?? [];
      return `${v.length} Parameter${v.length ? `: ${v.slice(0, 5).map((x) => `${x.name}=${x.wert !== undefined ? zahlText(x.wert) : "?"}`).join(", ")}${v.length > 5 ? " …" : ""}` : ""} · Stand ${e.stand}`;
    }
    case "parameter.setzen": {
      const g = (e.geaendert as string[]) ?? [];
      const v = (e.variablen as { name: string }[]) ?? [];
      return `ok · ${v.length} Parameter (${g.length} Objekt(e) neu berechnet) · Stand ${e.stand}`;
    }
    case "parameter.entfernen":
      return `ok · Parameter ${zitat(String(e.entfernt ?? ""))} entfernt · Stand ${e.stand}`;
    case "baugruppe.lesen": {
      const k = (e.komponenten as unknown[]) ?? [];
      const g = (e.gelenke as unknown[]) ?? [];
      const sl = e.stueckliste as { teileGesamt?: number; masseGesamtG?: number | null } | undefined;
      const masse = sl?.masseGesamtG != null ? `, ${zahlText(sl.masseGesamtG, 1)} g` : "";
      return `Baugruppe: ${k.length} Komponente(n), ${g.length} Gelenk(e)${sl ? `, ${sl.teileGesamt ?? 0} Teile${masse}` : ""} · Stand ${e.stand}`;
    }
  }
  return "";
}

// kollisionen.pruefen in Worten: „2 Kollisionen, 1 zu nah · 12 Teile, 30 nahe Paare · 3 Berührungen ausgenommen“, dann
// der schwerste Befund
function kollisionenKopf(e: Record<string, unknown>): string {
  const k = (e.kollisionen as number) ?? 0, n = (e.nah as number) ?? 0;
  const t = [k || n ? [k && `${k} ${k === 1 ? "Kollision" : "Kollisionen"}`, n && `${n} zu nah`].filter(Boolean).join(", ") : "Keine Kollision", `${e.koerper} ${e.koerper === 1 ? "Teil" : "Teile"}, ${e.paare} ${e.paare === 1 ? "nahes Paar" : "nahe Paare"}`];
  if (typeof e.beruehrungen === "number" && e.beruehrungen > 0) t.push(`${e.beruehrungen} Berührung(en) ausgenommen`);
  if (typeof e.unsicher === "number" && e.unsicher > 0) t.push(`${e.unsicher} knappe(s) Paar(e) ohne Kern-Bestätigung`);
  const b = (e.befunde as { art: string; aName: string; bName: string; abstand: number; volumen?: number }[] | undefined)?.[0];
  if (b) t.push(`zuerst ${zitat(b.aName)} – ${zitat(b.bName)}: ${b.art === "kollision" ? (b.volumen !== undefined ? `${zahlText(b.volumen, 1)} mm³` : "Durchdringung") : `${zahlText(b.abstand)} mm`}`);
  return `${t.join(" · ")}${typeof e.stand === "number" ? ` · Stand ${e.stand}` : ""}`;
}

// messen in Worten: das Wichtigste zuerst (Wand, Abstand, Mitte–Mitte, Winkel, Überlappung bzw. das Einzelmaß)
function messenKopf(e: Record<string, unknown>): string {
  return `${messenWorte(e)}${typeof e.stand === "number" ? ` · Stand ${e.stand}` : ""}`;
}
// … ohne Stand – auch der Messwert im Panel „Messen“ (fern/methoden-messen.ts)
export function messenWorte(e: Record<string, unknown>): string {
  const t: string[] = [];
  const w = e.wand as { wand: number; exakt?: boolean } | undefined;
  if (w) t.push(`Wand ${zahlText(w.wand)} mm${w.exakt ? " (exakt)" : ""}`);
  const ab = e.abstand as { min: number } | undefined;
  if (ab) t.push(`Abstand ${zahlText(ab.min)} mm`);
  const mi = e.mitte as { abstand: number } | undefined;
  if (mi) t.push(`Mitte–Mitte ${zahlText(mi.abstand)} mm`);
  if (typeof e.winkel === "number") t.push(`Winkel ${zahlText(e.winkel, 2)}°${e.parallel ? " (parallel)" : ""}`);
  if (typeof e.kollision === "boolean") t.push(e.kollision ? "Kollision" : "keine Kollision");
  const ue = e.ueberlappung as { volumen: number } | undefined;
  if (ue) t.push(`Überlappung ${zahlText(ue.volumen, 1)} mm³`);
  if (!t.length) {
    const a = e.a as { was: string; durchmesser?: number; laenge?: number; flaeche?: number; volumen?: number; tag?: number } | undefined;
    if (a) {
      if (a.durchmesser !== undefined) t.push(`Ø ${zahlText(a.durchmesser)} mm`);
      if (a.laenge !== undefined) t.push(`Länge ${zahlText(a.laenge)} mm`);
      if (a.volumen !== undefined) t.push(`${zahlText(a.volumen, 1)} mm³`);
      if (a.flaeche !== undefined && a.was !== "kante") t.push(`${zahlText(a.flaeche, 1)} mm²`);
      if (!t.length) t.push(a.was === "flaeche" && a.tag !== undefined ? `Fläche ${a.tag}` : a.was);
    }
  }
  return t.join(" · ");
}

export function groesse(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${zahlText(bytes / 1024, 1)} kB`;
  return `${zahlText(bytes / 1024 / 1024, 1)} MB`;
}

// ── Fehler in drei Teilen ────────────────────────────────────────────────────────────────────────────────

// Wege, auf die ein nächster Schritt verweist – im MCP Werkzeuge, in der CLI Unterbefehle
export interface Wege {
  szene: string;
  status: string;
  befehle: string;
  hilfe: string;
  meldungen: string;
  speichern: string;
  starten: string;
  antworten: string;
  verlauf: string;
}
export const MCP_WEGE: Wege = {
  szene: "formwerk_szene",
  status: "formwerk_status",
  befehle: "formwerk_befehle",
  hilfe: "formwerk_hilfe",
  meldungen: "formwerk_meldungen",
  speichern: 'formwerk_projekt {aktion: "speichern"}',
  starten: "formwerk_app",
  antworten: "formwerk_befehl_antworten",
  verlauf: 'formwerk_verlauf {aktion: "liste"}',
};
export const CLI_WEGE: Wege = {
  szene: "formwerk-cli szene",
  status: "formwerk-cli status",
  befehle: "formwerk-cli befehle",
  hilfe: "formwerk-cli hilfe",
  meldungen: "formwerk-cli meldungen",
  speichern: "formwerk-cli speichern",
  starten: "formwerk-cli starten",
  antworten: "formwerk-cli befehl … --offen",
  verlauf: "formwerk-cli verlauf liste",
};

export interface FehlerArt {
  kuerzel: string;
  message: string;
  daten: Record<string, unknown>;
}

const anforderungVon = (d: Record<string, unknown>) => d.anforderung as (AnforderungKurz & { felder?: unknown[]; beispiel?: string[] }) | undefined;
const erstesBeispiel = (d: Record<string, unknown>) => anforderungVon(d)?.beispiel?.[0];

// Genau ein nächster Schritt je Fehler – kurz, konkret, ohne Druck zum Erzwingen
export function naechsterSchritt(f: FehlerArt, w: Wege = MCP_WEGE): string {
  const d = f.daten;
  switch (f.kuerzel) {
    case "params": {
      const p = (d.probleme as { pfad: string; text: string }[] | undefined)?.[0];
      return p ? `${p.pfad ? `${p.pfad}: ` : ""}${p.text}` : "Params nach dem Schema des Werkzeugs korrigieren";
    }
    case "antwort_passt_nicht": {
      const b = erstesBeispiel(d);
      const i = typeof d.index === "number" ? d.index : 0;
      return `antworten[${i}] ersetzen${b ? ` – passend wäre z. B. "${b}"` : ""}${anforderungVon(d)?.hinweis ? ` (Frage: ${anforderungVon(d)!.hinweis})` : ""}`;
    }
    case "antworten_fehlen": {
      const b = erstesBeispiel(d);
      return `eine Antwort anhängen${b ? `, z. B. "${b}"` : ""}${anforderungVon(d)?.hinweis ? ` (Frage: ${anforderungVon(d)!.hinweis})` : ""}`;
    }
    case "befehl_unbekannt": {
      if (d.antwortenInId) return `nur die Id in id, Zahlen und Punkte in antworten`;
      if (typeof d.heisstJetzt === "string") return `id "${d.heisstJetzt}" nehmen`;
      if (typeof d.entfaellt === "string") return `nicht wiederholen – ${d.entfaellt}`;
      const a = d.aehnlich as string[] | undefined;
      return a?.length ? `meintest du ${a.join(", ")}?` : `${w.befehle} {suche: "…"} zeigt die Ids`;
    }
    case "nicht_gebaut":
      return `diesen Befehl gibt es noch nicht – ${w.befehle} {suche} nach einem anderen Weg`;
    case "befehl_fehler":
      return `Werte prüfen und den Aufruf korrigieren – ${w.befehle} {ids: ["${String(d.id ?? "…")}"], detail: "hilfe"} zeigt Ablauf und Beispiel`;
    case "belegt": {
      const b = d.befehl as { name?: string; quelle?: string } | undefined;
      const wer = b?.quelle === "nutzer" ? `Der Nutzer arbeitet in der App (${b.name ?? "Befehl"}) – ` : b ? `${b.name ?? "ein Fernbefehl"} ist offen${d.client ? ` (${String(d.client)})` : ""} – ` : "";
      return `${wer}warten (${w.status} zeigt, wann es frei ist) und erneut versuchen; den Befehl des Nutzers nur auf seinen ausdrücklichen Wunsch abbrechen`;
    }
    case "nicht_gefunden": {
      const k = d.kandidaten as { id: string; name: string }[] | undefined;
      if (k?.length) return `meintest du ${k.map((x) => `${x.name} (${x.id})`).join(", ")}?`;
      if (d.was === "tag") return typeof d.treffer === "number" ? "Filter anpassen – teile_suchen zeigt, was er trifft" : "Tags ändern sich mit jeder Bearbeitung – Abfrage (filter) nehmen oder neu suchen";
      if (d.was === "befehl") return `mit offenLassen: true starten, dann ${w.antworten}`;
      if (d.was === "datei") return "Pfad prüfen";
      if (d.was === "marke") return `${w.verlauf} zeigt Stände – neue Marke setzen (Marken verfallen nach 10 min)`;
      if (d.was === "sicherung") return "nichts wiederherzustellen – zuletzt geöffnete Projekte zeigt die Aktion zuletzt";
      if (d.was === "rolle") return Array.isArray(d.rollen) && d.rollen.length ? `eine vorhandene Rolle nehmen: ${(d.rollen as string[]).slice(0, 8).join(", ")}` : "eine Abfrage (filter) statt der Rolle nehmen";
      return `${w.szene} zeigt Ids und Namen`;
    }
    case "mehrdeutig": {
      const k = d.kandidaten as { id: string; name: string }[] | undefined;
      return `eine Id nehmen: ${(k ?? []).slice(0, 5).map((x) => x.id).join(", ")}`;
    }
    case "stand_veraltet":
      return `${w.szene} neu lesen (Stand ${d.stand}) und neu entscheiden`;
    case "ungespeichert":
      return `erst ${w.speichern} – verwerfen nur auf ausdrücklichen Wunsch des Nutzers`;
    case "datei_existiert":
      return "anderen Pfad nehmen – überschreiben nur auf ausdrücklichen Wunsch des Nutzers (ueberschreiben: true)";
    case "pfad_unzulaessig":
      return Array.isArray(d.erlaubt) ? `Pfad mit erlaubter Endung: ${(d.erlaubt as string[]).join(", ")}` : "absoluten Pfad oder ~/… mit passender Endung nehmen";
    case "zeitlimit":
    case "abgebrochen":
      if (d.ausgang === "unbekannt") return `${w.szene} lesen, bevor du wiederholst – sonst droht derselbe Schritt doppelt`;
      if (d.durch === "nutzer" || d.durch === "neuer_befehl") return "Der Nutzer hat übernommen – nachfragen, bevor du weitermachst";
      return f.kuerzel === "zeitlimit" ? "nichts übernommen – mit längerer Frist (zeitlimitMs) oder kleineren Schritten wiederholen" : "nichts übernommen – bei Bedarf erneut versuchen";
    case "verboten":
      return d.stattdessen ? `stattdessen: ${String(d.stattdessen)}` : "nicht wiederholen – den Nutzer fragen";
    case "kern_fehler":
      return "Eingaben prüfen (Maße, Auswahl) oder anders konstruieren";
    case "methode_unbekannt":
    case "version":
      return String(d.hinweis ?? "Formwerk neu starten (die installierte Version kann das)");
    case "kein_fenster":
    case "nicht_bereit":
      return String(d.hinweis ?? "kurz warten und erneut versuchen");
    case "keine_instanz":
      if (d.unsicher) return "Socket bzw. Ordner ist nicht sicher – Formwerk neu starten und die Rechte prüfen (nur der eigene Nutzer, 0700)";
      if (d.startAbgeschaltet) return "Den Nutzer bitten, Formwerk zu öffnen (Starten ist hier abgeschaltet)";
      if (d.nurVerbinden) return `${w.starten} startet Formwerk (lesende Werkzeuge verbinden nur)`;
      return `${w.starten} startet bzw. verbindet Formwerk`;
    case "verbindung_weg":
      return "erneut aufrufen – der nächste Aufruf verbindet neu";
    case "start_fehlgeschlagen":
      return "Formwerk-Installation prüfen oder unsichtbar starten";
    case "stapel_fehler": {
      const i = typeof d.index === "number" ? d.index : 0;
      if (d.zurueckgesetzt === false) return `${typeof d.grund === "string" ? d.grund : "nicht zurückgesetzt"} – ${w.szene} lesen und den Nutzer fragen, bevor es weitergeht`;
      if (d.kuerzel === "pruefe") return `Maße prüfen: schritte[${i}] (pruefe) oder die Schritte davor korrigieren und den Stapel neu senden`;
      const b = erstesBeispiel(d);
      return `schritte[${i}] korrigieren${b ? ` – passend wäre z. B. "${b}"` : ""} und den Stapel neu senden (alles ist zurückgesetzt)`;
    }
    case "pausiert":
      return "warten, bis der Nutzer „Weiter“ drückt";
    case "gestoppt":
      return "den Nutzer fragen, bevor es weitergeht";
    case "ueberlastet":
    case "zu_gross":
      return "weniger auf einmal verlangen (max, ab) und erneut versuchen";
    case "oberflaeche_neu_geladen":
      return `${w.szene} lesen, bevor du wiederholst`;
  }
  return `${w.meldungen} lesen`;
}

// Daten des Fehlers für das JSON: Kürzel zuerst, die offene Frage nur kurz, Listen gekappt
export function fehlerDaten(f: FehlerArt): Record<string, unknown> {
  const { anforderung, probleme, kandidaten, ...rest } = f.daten as Record<string, unknown> & { anforderung?: Record<string, unknown>; probleme?: unknown[]; kandidaten?: unknown[] };
  const aus: Record<string, unknown> = { fehler: f.kuerzel, ...rest };
  if (probleme) aus.probleme = probleme.slice(0, 5);
  if (kandidaten) aus.kandidaten = kandidaten.slice(0, 10);
  if (anforderung && typeof anforderung === "object") {
    const a = anforderung as { hinweis?: string; beispiel?: string[]; felder?: ({ id?: string; name: string } | string)[] };
    aus.anforderung = {
      hinweis: a.hinweis,
      beispiel: a.beispiel ?? [],
      ...(a.felder?.length && { felder: a.felder.map((x) => (typeof x === "string" ? x : (x.id ?? x.name))) }),
    };
  }
  return aus;
}

export function fehlerText(f: FehlerArt, w: Wege = MCP_WEGE): string {
  return [`Fehler ${f.kuerzel}: ${f.message}`, `→ ${naechsterSchritt(f, w)}`, JSON.stringify(fehlerDaten(f))].join("\n");
}

// ── Harte Grenze ─────────────────────────────────────────────────────────────────────────────────────────

// Die längste Liste im Wert (Tiefe ≤ 4) – Pfad dorthin und Länge ihres JSON
function laengsteListe(x: unknown, pfad: (string | number)[] = [], tiefe = 0): { pfad: (string | number)[]; zeichen: number } | null {
  if (tiefe > 4 || !x || typeof x !== "object") return null;
  let best: { pfad: (string | number)[]; zeichen: number } | null = null;
  if (Array.isArray(x)) {
    if (x.length > 1) best = { pfad, zeichen: JSON.stringify(x).length };
  } else {
    for (const [k, v] of Object.entries(x)) {
      const l = laengsteListe(v, [...pfad, k], tiefe + 1);
      if (l && (!best || l.zeichen > best.zeichen)) best = l;
    }
  }
  return best;
}

// Seitenlisten, deren Fortsetzung eigene Schlüssel in `weiter` hat (objekt.info: weiter.flaechen/.kanten); alle
// anderen Listen auf oberster Ebene setzen weiter.ab
const EIGENE_SEITE = new Set(["flaechen", "kanten"]);

// Listen auf oberster Ebene, deren Einträge das Ausgabeschema auch als bloße Id erlaubt (ergebnisse.ts ObjektOderId:
// neu/geaendert der Befehls- und Stapel-Ergebnisse). Alle anderen Listen werden beim Kappen abgeschnitten – sonst
// lehnte das SDK die ganze Antwort ab (gruppen/regionen/rezepte von formwerk_szene verlangen Objekte).
export const ALS_ID_LISTEN: ReadonlySet<string> = new Set(["neu", "geaendert"]);

// Kürzt einen Wert so lange an seiner längsten Liste, bis sein JSON höchstens `grenze` Zeichen hat. Ergebnis gültig
// und vollständig strukturiert; `gekuerzt` sagt wo und wie viel. Nur Listen, die sich seitenweise nachladen lassen
// (`seiten`: Schlüssel auf oberster Ebene; ohne Angabe alle obersten), bekommen mehr/weiter (Beginn der nächsten
// Seite = bisheriges ab dieser Liste + behaltene Einträge). Andere Listen werden abgeschnitten; nur die in `alsId`
// (oberste Ebene) – etwa die neuen Objekte eines Befehls, den man nicht wiederholen darf – behalten ihre Einträge
// so weit wie möglich als Id statt ganz zu verschwinden.
export function kappen<T>(
  wert: T,
  grenze: number,
  ab: number | Record<string, number> = 0,
  seiten?: ReadonlySet<string>,
  alsId: ReadonlySet<string> = ALS_ID_LISTEN,
): { wert: T; gekuerzt?: { pfad: string; behalten: number; von: number; weiterAb?: number } } {
  let text = JSON.stringify(wert);
  if (text.length <= grenze) return { wert };
  const kopie = JSON.parse(text) as Record<string, unknown>;
  let letzte: { pfad: string; behalten: number; von: number; weiterAb?: number } | undefined;
  for (let runde = 0; runde < 20 && text.length > grenze; runde++) {
    const l = laengsteListe(kopie);
    if (!l) break;
    let ziel: unknown = kopie;
    for (const k of l.pfad.slice(0, -1)) ziel = (ziel as Record<string | number, unknown>)[k];
    const schluessel = l.pfad.at(-1)!;
    const liste = (ziel as Record<string | number, unknown[]>)[schluessel]!;
    const pfad = l.pfad.join(".");
    const von = letzte && letzte.pfad === pfad ? letzte.von : liste.length;
    const blaetterbar = l.pfad.length === 1 && (!seiten || seiten.has(String(schluessel)));
    // nicht blätterbar und das Schema erlaubt Ids: Einträge mit Id werden zur Id (die Identität bleibt, nur die Details fehlen)
    const idVon = (x: unknown) => (x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string" ? (x as { id: string }).id : null);
    const voll = [...liste];
    const mitIds = !blaetterbar && l.pfad.length === 1 && alsId.has(String(schluessel)) && voll.some((x) => idVon(x) !== null);
    const setzen = (n: number) => ((ziel as Record<string | number, unknown[]>)[schluessel] = mitIds ? [...voll.slice(0, n), ...voll.slice(n).map((x) => idVon(x) ?? x)] : voll.slice(0, n));
    // binär: wie viele passen noch ganz (mit Platz für mehr/weiter/gekuerzt)?
    let unten = 0;
    let oben = voll.length - 1;
    while (unten < oben) {
      const mitte = Math.ceil((unten + oben) / 2);
      setzen(mitte);
      if (JSON.stringify(kopie).length <= grenze - 120) unten = mitte;
      else oben = mitte - 1;
    }
    setzen(unten);
    if (mitIds && JSON.stringify(kopie).length > grenze - 120) {
      // selbst als Ids zu lang: dann doch abschneiden (ohne Fortsetzung)
      (ziel as Record<string | number, unknown[]>)[schluessel] = voll.slice(0, unten);
    }
    let weiterAb: number | undefined;
    if (blaetterbar) {
      const k = String(schluessel);
      const eigen = EIGENE_SEITE.has(k);
      const start = typeof ab === "number" ? (eigen ? 0 : ab) : (ab[k] ?? 0);
      weiterAb = start + unten;
      kopie.mehr = true;
      kopie.weiter = { ...((kopie.weiter as object) ?? {}), [eigen ? k : "ab"]: weiterAb };
    }
    letzte = { pfad, behalten: unten, von, ...(weiterAb !== undefined && { weiterAb }) };
    kopie.gekuerzt = `${pfad}: ${unten} von ${von}${mitIds ? " ganz, der Rest als Id" : ""}`;
    text = JSON.stringify(kopie);
  }
  // Rückfall: ohne kürzbare Liste – etwa ein langer Text-Parameter (bis 64 KB) – die längsten Texte kürzen,
  // bis die Grenze hält; das JSON bleibt gültig und sagt, was fehlt
  for (let runde = 0; runde < 20 && text.length > grenze; runde++) {
    const t = laengsterText(kopie);
    if (!t || t.laenge < 64) break;
    let ziel: unknown = kopie;
    for (const k of t.pfad.slice(0, -1)) ziel = (ziel as Record<string | number, unknown>)[k];
    const schluessel = t.pfad.at(-1)!;
    const alt = (ziel as Record<string | number, string>)[schluessel]!;
    const behalten = Math.max(0, alt.length - (text.length - grenze) - 160);
    (ziel as Record<string | number, string>)[schluessel] = `${alt.slice(0, behalten)}… (+${alt.length - behalten} Zeichen)`;
    kopie.gekuerzt = `${t.pfad.join(".")}: Text auf ${behalten} von ${alt.length} Zeichen gekürzt`;
    text = JSON.stringify(kopie);
  }
  return { wert: kopie as T, ...(letzte && { gekuerzt: letzte }) };
}

// Der längste Text im Wert (Tiefe ≤ 6) – für den Rückfall von kappen()
function laengsterText(x: unknown, pfad: (string | number)[] = [], tiefe = 0): { pfad: (string | number)[]; laenge: number } | null {
  if (typeof x === "string") return pfad.length ? { pfad, laenge: x.length } : null;
  if (tiefe > 6 || !x || typeof x !== "object") return null;
  let best: { pfad: (string | number)[]; laenge: number } | null = null;
  for (const [k, v] of Array.isArray(x) ? x.map((y, i) => [i, y] as const) : Object.entries(x)) {
    if (k === "gekuerzt") continue;
    const l = laengsterText(v, [...pfad, k], tiefe + 1);
    if (l && (!best || l.laenge > best.laenge)) best = l;
  }
  return best;
}
