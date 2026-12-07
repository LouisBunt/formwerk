// Kurze Ergebnisse der Fernsteuerung als zod-Schemas – rein, ohne Oberfläche. Eine Quelle für drei
// Nutzer: die Oberfläche baut die Kurzformen danach (kurzform.ts, Typen über z.infer), der MCP leitet daraus je
// Werkzeug das outputSchema ab und schickt dasselbe JSON als structuredContent, und die Tests prüfen echte
// Ergebnisse dagegen (scripts/fern-ausgabe-test.ts).
//
// Regeln: Zahlen sind Zahlen (gerundet auf 0,001 mm · 0,1 mm² · 0,1 mm³ · 0,01°), leere Listen und Standardwerte
// fehlen. Alle Objekte sind „locker“ (weitere Felder erlaubt): eine neuere App darf additiv mehr schicken, ohne dass
// ein älterer MCP ihre Antworten verwirft. Keine Beschreibungen – sie kosten in tools/list Platz, die Felder sprechen
// für sich.

import { z } from "zod";

const Zahl = z.number();
const Ganz = z.number().int();
const Vec3 = z.tuple([Zahl, Zahl, Zahl]);
const Texte = z.array(z.string());
const Art = z.enum(["flaeche", "kante", "element"]); // element: Skizzenpunkte und -elemente

// Rundung der Kurzformen
const runden = (v: number, schritt: number) => {
  const x = Math.round(v / schritt) * schritt;
  const r = Number(x.toFixed(Math.max(0, -Math.floor(Math.log10(schritt)))));
  return Object.is(r, -0) ? 0 : r;
};
export const mm = (v: number) => runden(v, 0.001);
export const mm2 = (v: number) => runden(v, 0.1);
export const mm3 = (v: number) => runden(v, 0.1);
export const grad = (v: number) => runden(v, 0.01);
export const vecMm = (v: readonly number[]): [number, number, number] => [mm(v[0]!), mm(v[1]!), mm(v[2]!)];
// Richtungen: auf 1e-4 (reicht für Normalen, spart Stellen)
export const richtungKurz = (v: readonly number[]): [number, number, number] => [runden(v[0]!, 1e-4), runden(v[1]!, 1e-4), runden(v[2]!, 1e-4)];

// ── Bausteine ────────────────────────────────────────────────────────────────────────────────────────────

// Ein Objekt in ~140 Zeichen: Hülle (Welt) und Volumen aus dem Info-Zwischenspeicher
export const ObjektKurz = z.looseObject({
  id: z.string(),
  name: z.string(),
  art: z.string(),
  min: Vec3.optional(),
  max: Vec3.optional(),
  volumen: Zahl.optional(),
  sichtbar: z.literal(false).optional(),
  gesperrt: z.literal(true).optional(),
  imExport: z.literal(false).optional(), // 1.1: „Im Export“ aus (Bezugsteil) – fehlt, wenn an
  darstellung: z.enum(["quader", "konvex"]).optional(), // 1.1: als Hüllkörper gezeigt
  erzeuger: z.string().optional(), // Art, z. B. „gehaeuse“
  gruppe: z.string().optional(),
  ebene: z.looseObject({ ursprung: Vec3, normale: Vec3 }).optional(), // Konstruktionsebene, Kurve
  verwaist: z.literal(true).optional(),
  wert: Zahl.optional(), // Maß
  komponente: z.string().optional(), // Instanz
});
export type ObjektKurz = z.infer<typeof ObjektKurz>;

export const TeileKurzform = z.looseObject({ objekt: z.string(), art: Art, tags: z.array(Ganz) });
export type TeileKurzform = z.infer<typeof TeileKurzform>;

export const RegionKurz = z.looseObject({ id: z.string(), kurven: Texte });

// Die offene Frage eines Befehls, nur was zum Antworten nötig ist (die volle liefert formwerk_befehl_antworten)
export const AnforderungKurz = z.looseObject({
  hinweis: z.string(),
  beispiel: Texte,
  felder: Texte.optional(), // „Breite [mm] = 40“ bzw. „hoehe=…“
  optionen: Texte.optional(), // „abziehen“, „modus=neu (an)“
  abgelehnt: z.string().optional(),
  info: Texte.optional(),
});
export type AnforderungKurz = z.infer<typeof AnforderungKurz>;

const Weiter = z.looseObject({ ab: Ganz });

// ── Ergebnisse ───────────────────────────────────────────────────────────────────────────────────────────

// befehl.ausfuehren/antworten, erzeuger.setzen, datei.importieren mit ausgabe kurz bzw. ids (neu/geaendert dann Ids)
const ObjektOderId = z.union([ObjektKurz, z.string()]);
export const BefehlKurz = z.looseObject({
  ok: z.literal(true),
  befehl: z.string(),
  status: z.enum(["fertig", "wartet"]).optional(),
  schritt: z.string().optional(), // Verlaufsschritt(e), z. B. „Quader“
  stand: Ganz,
  neu: z.array(ObjektOderId),
  geaendert: z.array(ObjektOderId),
  entfernt: Texte,
  regionen: z.array(RegionKurz).optional(),
  anforderung: AnforderungKurz.optional(), // status wartet
  aliase: z.record(z.string(), z.string()).optional(),
  daten: z.record(z.string(), z.unknown()).optional(),
  info: Texte.optional(), // Infozeilen der letzten Frage (≤ 5)
  meldung: z.string().optional(),
  warnungen: Texte.optional(),
  hinweis: z.string().optional(), // MCP: „⧉ unsichtbar …“, Versionshinweis
  pfad: z.string().optional(), // Import
  format: z.string().optional(),
  probelauf: z.literal(true).optional(), // pruefen: gerechnet und zurückgesetzt
});
export type BefehlKurz = z.infer<typeof BefehlKurz>;

// stapel.ausfuehren kurz: wie ein Befehl, dazu Zahl der Schritte, Prüfungen, Aliase
export const StapelKurz = BefehlKurz.safeExtend({
  schritte: Ganz,
  zusammengefasst: z.literal(false).optional(), // nur wenn NICHT ein Verlaufsschritt (der Nutzer arbeitete dazwischen)
  pruefungen: z.array(z.looseObject({ index: Ganz, ok: z.boolean() })).optional(),
});
export type StapelKurz = z.infer<typeof StapelKurz>;

export const SzeneKurz = z.looseObject({
  stand: Ganz,
  projekt: z.looseObject({ name: z.string(), ungespeichert: z.literal(true).optional(), pfad: z.string().optional() }),
  welt: z.looseObject({ raster: Zahl, rasterGrob: Zahl }),
  objekte: z.array(ObjektKurz),
  anzahl: Ganz, // alle passenden Objekte (auch die der weiteren Seiten)
  regionen: z.array(RegionKurz).optional(),
  // objekte: bei großer Auswahl nur die ersten (protokoll.ts VORGABEN.szeneAuswahlMax), anzahl nennt dann alle
  auswahl: z.looseObject({ objekte: Texte.optional(), anzahl: Ganz.optional(), teile: z.array(TeileKurzform).optional() }).optional(),
  verlauf: z.looseObject({ zurueck: z.string().optional(), vor: z.string().optional(), schritte: Ganz.optional() }).optional(),
  befehl: z.looseObject({ id: z.string(), name: z.string(), quelle: z.string() }).optional(),
  // Gruppen (Mitglieder tragen gruppe), Referenzbilder; voll: seit war zu alt, das ist die ganze Szene
  // 1.1: eltern (Baugruppen-Hierarchie). Bei vielen Gruppen (mehr als VORGABEN.szeneGruppenMax) nur die der gezeigten
  // Objekte samt ihren Eltern – gruppenAnzahl nennt dann alle
  gruppen: z.array(z.looseObject({ id: z.string(), name: z.string(), anzahl: Ganz, eltern: z.string().optional() })).optional(),
  gruppenAnzahl: Ganz.optional(),
  referenzbilder: z.array(z.looseObject({ id: z.string(), datei: z.string(), ebene: z.string() })).optional(),
  rezepte: z.array(z.looseObject({ id: z.string(), name: z.string(), parameter: Texte, teile: Ganz })).optional(), // Rezepte des Projekts
  variablen: z.array(z.looseObject({ name: z.string(), ausdruck: z.string(), wert: Zahl.optional() })).optional(),
  komponenten: z.array(z.looseObject({ id: z.string(), name: z.string(), instanzen: Ganz })).optional(),
  gelenke: z.array(z.looseObject({ id: z.string(), name: z.string(), art: z.string(), a: z.string(), b: z.string(), wert: Zahl })).optional(),
  voll: z.literal(true).optional(),
  mehr: z.literal(true).optional(),
  weiter: Weiter.optional(),
});
export type SzeneKurz = z.infer<typeof SzeneKurz>;
// szene.lesen mit seit: nur die Änderungen seit dem Stand und wer sie gemacht hat
export const SzeneDeltaKurz = z.looseObject({
  stand: Ganz,
  seit: Ganz,
  neu: z.array(ObjektKurz),
  geaendert: z.array(ObjektKurz),
  entfernt: Texte,
  schritte: z.array(z.looseObject({ stand: Ganz, name: z.string(), quelle: z.string(), client: z.string().optional() })),
});
// Ausgabe von formwerk_szene: eine der beiden Formen (das SDK braucht ein Objekt-Schema, keine Vereinigung) – die Tests
// prüfen jede Form streng mit ihrem eigenen Schema
export const SzeneOderDelta = SzeneKurz.partial().safeExtend({ stand: Ganz, seit: Ganz.optional(), neu: SzeneDeltaKurz.shape.neu.optional(), geaendert: SzeneDeltaKurz.shape.geaendert.optional(), entfernt: Texte.optional(), schritte: SzeneDeltaKurz.shape.schritte.optional() });

// Flächen mit loch/rollen, Kanten mit ihren Nachbarflächen und dem Knick (Grad, + konvex, − konkav)
export const FlaecheKurz = z.looseObject({ tag: Ganz, typ: z.string(), flaeche: Zahl, mitte: Vec3, normale: Vec3.optional(), radius: Zahl.optional(), achse: Vec3.optional(), loch: z.literal(true).optional(), rollen: Texte.optional() });
export const KanteKurz = z.looseObject({ tag: Ganz, typ: z.string(), laenge: Zahl, a: Vec3, b: Vec3, radius: Zahl.optional(), flaechen: z.array(Ganz).optional(), knick: Zahl.optional() });
export type FlaecheKurz = z.infer<typeof FlaecheKurz>;
export type KanteKurz = z.infer<typeof KanteKurz>;

export const ObjektInfoKurz = z.looseObject({
  id: z.string(),
  name: z.string(),
  art: z.string(),
  min: Vec3.optional(),
  max: Vec3.optional(),
  volumen: Zahl.optional(),
  flaeche: Zahl.optional(),
  gueltig: z.boolean().optional(),
  anzahl: z.looseObject({ koerper: Ganz, flaechen: Ganz, kanten: Ganz }).optional(),
  erzeuger: z.looseObject({ art: z.string(), bearbeitbar: z.boolean(), grund: z.string().optional(), parameter: z.record(z.string(), z.unknown()).optional() }).optional(),
  sichtbar: z.literal(false).optional(),
  gesperrt: z.literal(true).optional(),
  imExport: z.literal(false).optional(), // 1.1
  darstellung: z.enum(["quader", "konvex"]).optional(), // 1.1
  herkunft: z.looseObject({ datei: z.string(), pfad: Texte.optional(), bearbeitet: z.literal(true).optional() }).optional(), // 1.1: aus einem Import
  gruppe: z.string().optional(),
  ebene: z.looseObject({ ursprung: Vec3, normale: Vec3 }).optional(),
  flaechen: z.array(FlaecheKurz).optional(),
  kanten: z.array(KanteKurz).optional(),
  fangpunkte: z.array(z.looseObject({ art: z.string(), p: Vec3, tag: Ganz })).optional(),
  // Rollen, Merkmale, Netzkörper, Kurve, Erzeuger-Schema, Hinweise
  rollen: Texte.optional(),
  merkmale: z.array(z.looseObject({ id: z.string(), art: z.string(), verwaist: z.literal(true).optional() })).optional(),
  dreiecke: Ganz.optional(),
  punkte: Ganz.optional(),
  dicht: z.boolean().optional(),
  offeneKanten: Ganz.optional(),
  mehrfachKanten: Ganz.optional(),
  falscheKanten: Ganz.optional(),
  komponenten: Ganz.optional(),
  selbstueberschneidungen: Ganz.optional(),
  laenge: Zahl.optional(),
  geschlossen: z.boolean().optional(),
  schema: z.record(z.string(), z.unknown()).optional(),
  // Skizze – Status wie die Statusleiste, Elemente in Welt (Nummern = tag für art „element“), Konflikte
  skizze: z
    .looseObject({
      status: z.string(),
      text: z.string(),
      freiheitsgrade: Ganz,
      anzahl: z.looseObject({ punkte: Ganz, elemente: Ganz, bedingungen: Ganz, masse: Ganz }),
      frei: z.array(Ganz).optional(),
      konflikte: z.array(z.looseObject({ n: Ganz, art: z.string(), refs: z.array(Ganz), text: z.string() })).optional(),
      elemente: z.array(z.looseObject({ n: Ganz, typ: z.string() })),
    })
    .optional(),
  hinweise: Texte.optional(),
  werkstoff: z.looseObject({ id: z.string(), name: z.string(), dichte: Zahl }).optional(),
  masseG: Zahl.optional(),
  gelenke: z.array(z.looseObject({ id: z.string(), name: z.string(), art: z.string(), partner: z.string(), wert: Zahl })).optional(),
  mehr: z.literal(true).optional(),
  weiter: z.looseObject({ flaechen: Ganz.optional(), kanten: Ganz.optional() }).optional(),
  stand: Ganz,
});
export type ObjektInfoKurz = z.infer<typeof ObjektInfoKurz>;
// formwerk_objekt_info: ein Objekt oder mit ids mehrere ({objekte, stand}) – das SDK braucht ein Objekt-Schema; die Tests
// prüfen jede Form streng mit ihrem eigenen
export const ObjektInfoListe = z.looseObject({ objekte: z.array(ObjektInfoKurz.omit({ stand: true })), stand: Ganz });
export const ObjektInfoOderListe = ObjektInfoKurz.partial().safeExtend({ stand: Ganz, objekte: ObjektInfoListe.shape.objekte.optional() });

// messen: a (und b) mit ihren Einzelmaßen, Abstand, Mitte–Mitte, Winkel, Kollision, Überlappung, Wand
const MessTeil = z.looseObject({
  was: z.string(),
  objekt: z.string().optional(),
  tag: Ganz.optional(),
  typ: z.string().optional(),
  punkt: Vec3.optional(),
  flaeche: Zahl.optional(),
  mitte: Vec3.optional(),
  normale: Vec3.optional(),
  radius: Zahl.optional(),
  durchmesser: Zahl.optional(),
  achse: z.looseObject({ punkt: Vec3, richtung: Vec3 }).optional(),
  laenge: Zahl.optional(),
  volumen: Zahl.optional(),
  min: Vec3.optional(),
  max: Vec3.optional(),
  schwerpunkt: Vec3.optional(),
});
export const MessenKurz = z.looseObject({
  a: MessTeil,
  b: MessTeil.optional(),
  abstand: z.looseObject({ min: Zahl, von: Vec3, nach: Vec3, delta: Vec3 }).optional(),
  mitte: z.looseObject({ abstand: Zahl, von: Vec3, nach: Vec3 }).optional(),
  winkel: Zahl.optional(),
  parallel: z.literal(true).optional(),
  kollision: z.boolean().optional(),
  ueberlappung: z.looseObject({ volumen: Zahl, min: Vec3.optional(), max: Vec3.optional() }).optional(),
  wand: z.looseObject({ wand: Zahl, von: Vec3, nach: Vec3, gegen: Ganz.optional(), exakt: z.literal(true).optional() }).optional(),
  stand: Ganz,
});

// 1.1 kollisionen.pruefen
const KollisionsPaarKurz = z.looseObject({
  a: z.string(),
  b: z.string(),
  aName: z.string(),
  bName: z.string(),
  art: z.enum(["kollision", "nah"]),
  abstand: Zahl,
  von: Vec3,
  nach: Vec3,
  tiefe: Zahl.optional(),
  volumen: Zahl.optional(),
  min: Vec3.optional(),
  max: Vec3.optional(),
  exakt: z.literal(true).optional(),
});
export const KollisionenKurz = z.looseObject({
  kollisionen: Ganz,
  nah: Ganz,
  beruehrungen: Ganz,
  koerper: Ganz,
  paare: Ganz,
  ausgelassen: z.looseObject({ gruppe: Ganz, gesperrt: Ganz }).optional(),
  exakt: Ganz,
  dauerMs: Ganz,
  befunde: z.array(KollisionsPaarKurz),
  ab: Ganz.optional(),
  weitere: Ganz.optional(),
  text: z.string().optional(),
  stand: Ganz,
});

export const TrefferKurz = z.looseObject({ objekt: z.string().optional(), tag: Ganz, typ: z.string(), mitte: Vec3, normale: Vec3.optional(), radius: Zahl.optional(), laenge: Zahl.optional(), flaeche: Zahl.optional() });
export const TeileKurz = z.looseObject({
  art: Art,
  objekt: z.string().optional(),
  treffer: z.array(TrefferKurz).optional(), // fehlt bei detail tags
  teile: z.array(TeileKurzform),
  anzahl: Ganz,
  mehr: z.literal(true).optional(),
  weiter: Weiter.optional(),
  stand: Ganz,
});
export type TeileKurz = z.infer<typeof TeileKurz>;

export const BefehlEintrag = z.looseObject({
  rolle: z.enum(["baustein","werkzeug"]).optional(),
  id: z.string(),
  name: z.string(),
  zweck: z.string(),
  braucht: Texte.optional(),
  fern: z.literal(false).optional(),
  stattdessen: z.string().optional(),
  fehlt: z.literal(true).optional(), // noch nicht gebaut
  // detail hilfe
  vorher: z.string().optional(),
  ablauf: Texte.optional(),
  felder: Texte.optional(), // Felder von „parameter“: eine Zeile je Feld (Name, Typ, Pflicht/Vorgabe, Grenzen)
  hinweise: Texte.optional(),
  beispiele: z.array(z.looseObject({ aufbau: Texte.optional(), antworten: z.array(z.unknown()), ergebnis: z.string() })).optional(),
});
export const BefehleKurz = z.looseObject({
  gruppen: z.record(z.string(), Texte).optional(), // detail ids
  befehle: z.array(BefehlEintrag).optional(),
  anzahl: Ganz,
  mehr: z.literal(true).optional(),
});
export type BefehleKurz = z.infer<typeof BefehleKurz>;
export type BefehlEintrag = z.infer<typeof BefehlEintrag>;

// ── Werkzeuge, deren Kurzform der MCP selbst baut ────────────────────────────────────────────────────────

export const StatusKurz = z.looseObject({
  app: z.string(), // Version der App („?“ ohne Verbindung)
  mcp: z.string(),
  protokoll: Ganz,
  modus: z.enum(["fenster", "unsichtbar"]),
  bereit: z.boolean(),
  projekt: z.looseObject({ name: z.string(), ungespeichert: z.literal(true).optional(), pfad: z.string().optional() }).optional(),
  stand: Ganz.optional(),
  befehl: z.looseObject({ id: z.string(), name: z.string(), quelle: z.string() }).optional(),
  clients: Texte,
  methoden: Texte.optional(),
  hinweise: Texte.optional(),
  // Live-Modus: nur, wenn etwas los ist (pausiert, gestoppt, Auftrag, Übergabe)
  live: z.looseObject({ tempo: z.string(), pausiert: z.boolean(), gestoppt: z.boolean(), auftrag: z.string().optional(), uebergabe: z.looseObject({ name: z.string() }).optional() }).optional(),
});
export type StatusKurz = z.infer<typeof StatusKurz>;

// formwerk_rezept: jede Antwort ok + stand; lesen/regal mit rezepte, die anderen mit rezept, objekte (Hülle, Volumen), werte
export const RezeptKurz = z.looseObject({
  ok: z.literal(true),
  stand: Ganz,
  aktion: z.string().optional(),
  rezept: z.union([z.string(), z.looseObject({ id: z.string(), name: z.string() })]).optional(),
  rezepte: z.array(z.looseObject({ id: z.string().optional(), name: z.string() })).optional(),
  werte: z.record(z.string(), Zahl).optional(),
  objekte: z.array(ObjektOderId).optional(),
  entfernt: Texte.optional(),
  schritte: z.union([Ganz, z.array(z.unknown())]).optional(),
  geaendert: z.union([z.string(), Texte]).optional(),
  warnungen: Texte.optional(),
  probelauf: z.literal(true).optional(),
  unveraendert: z.literal(true).optional(),
  aufnahme: z.looseObject({ name: z.string() }).optional(),
});
export type RezeptKurz = z.infer<typeof RezeptKurz>;

// formwerk_verlauf: Undo/Redo (ausgefuehrt), Liste (schritte, aktuell), Marke (marke), zurücksetzen – je nach aktion
export const VerlaufKurz = z.looseObject({
  liste: z.array(z.looseObject({ name: z.string(), nr: Ganz, nurAuswahl: z.boolean() })).optional(),
  jetzt: Ganz.optional(), epoche: Ganz.optional(), gekuerzt: Ganz.optional(),
  zurueck: z.string().optional(),
  vor: z.string().optional(),
  ausgefuehrt: Ganz.optional(),
  schritte: z.array(z.looseObject({ index: Ganz, name: z.string(), quelle: z.string().optional(), client: z.string().optional(), stand: Ganz.optional(), objekte: Texte.optional(), teile: Ganz.optional() })).optional(),
  aktuell: Ganz.optional(),
  marke: z.string().optional(),
  zurueckgesetzt: z.literal(true).optional(),
  mehr: z.literal(true).optional(),
  weiter: Weiter.optional(),
  stand: Ganz,
});
// formwerk_warten: Ereignisse seit, letzte Nummer (für seit), Stand; bis frei: ob frei
// formwerk_live: Zustand des Live-Modus; ignoriert nennt, was die eigene Wahl des Nutzers blockierte
export const LiveKurz = z.looseObject({
  aktiv: z.boolean(),
  tempo: z.string(),
  zeiger: z.boolean(),
  kameraFolgen: z.boolean(),
  pausiert: z.boolean(),
  gestoppt: z.boolean(),
  schritte: Ganz,
  auftrag: z.string().optional(),
  fertig: z.boolean().optional(),
  grund: z.string().optional(),
  ignoriert: z.array(z.looseObject({ was: z.string(), grund: z.string() })).optional(),
});
export type LiveKurz = z.infer<typeof LiveKurz>;
export const WartenKurz = z.looseObject({
  ereignisse: z.array(z.looseObject({ nr: Ganz, art: z.string(), wer: z.string(), text: z.string().optional(), stand: Ganz.optional() })),
  letzte: Ganz,
  stand: Ganz,
  frei: z.boolean().optional(),
  befehl: z.looseObject({ id: z.string(), name: z.string(), quelle: z.string() }).optional(),
  pausiert: z.boolean().optional(),
  mehr: z.literal(true).optional(),
});
export const AuswahlKurz = z.looseObject({ objekte: Texte.optional(), teile: z.array(TeileKurzform).optional(), stand: Ganz });
export const ProjektKurz = z.looseObject({
  projekt: z.looseObject({ name: z.string(), pfad: z.string().nullable().optional() }).optional(),
  pfad: z.string().optional(),
  bytes: Ganz.optional(),
  objekte: Ganz.optional(),
  stand: Ganz.optional(),
  // zuletzt (projekte), wiederherstellen (wiederhergestellt/verworfen), einfuegen (wie ein Befehl: neu …)
  projekte: z.array(z.looseObject({ pfad: z.string(), name: z.string(), zeit: z.string() })).optional(),
  wiederhergestellt: z.boolean().optional(),
  verworfen: z.literal(true).optional(),
  neu: z.array(ObjektOderId).optional(),
});
export const ExportKurz = z.looseObject({ pfad: z.string(), format: z.string(), bytes: Ganz, koerper: Texte.optional(), flach: z.literal(true).optional(), hinweise: Texte.optional(), dateien: Texte.optional(), objekte: z.array(z.looseObject({ id: z.string(), name: z.string() })).optional() });
// je Kachel Ansicht (oder Kamera), Projektion und mm/px; Stand der Szene im Bild; Hinweise
export const BildKurz = z.looseObject({
  breite: Ganz,
  hoehe: Ganz,
  bytes: Ganz,
  kamera: z.unknown().optional(),
  kacheln: z.array(z.looseObject({ ansicht: z.string().optional(), kamera: z.unknown().optional(), projektion: z.string(), mmProPixel: Zahl })).optional(),
  stand: Ganz.optional(),
  warnungen: Texte.optional(),
});
export const KameraKurz = z.looseObject({ position: Vec3, ziel: Vec3, ansicht: z.string().optional(), anzeige: z.looseObject({ projektion: z.string(), raster: z.boolean(), hervorgehoben: Ganz.optional(), bisMs: Zahl.optional(), warnungen: Texte.optional() }).optional() });
// quelle log – die Zeilen der Logdatei
export const MeldungenKurz = z.looseObject({ meldungen: z.array(z.looseObject({ nr: Ganz, art: z.string(), text: z.string() })), letzte: Ganz, datei: z.string().optional(), zeilen: Texte.optional(), mehr: z.literal(true).optional() });
export const HilfeKurz = z.looseObject({ thema: z.string().optional(), themen: Texte.optional(), text: z.string().optional() });
export const AppKurz = z.looseObject({ aktion: z.string(), modus: z.string().optional(), status: StatusKurz.optional(), beendet: z.boolean().optional(), fenster: z.unknown().optional() });
// formwerk_befehl_antworten: Befehl kurz (antworten), offene Frage (lesen) oder Abbruch – je nach Aufruf
export const AntwortenKurz = z.looseObject({ befehl: z.unknown().optional(), status: z.string().optional(), anforderung: z.unknown().optional(), abgebrochen: z.boolean().optional(), stand: Ganz.optional() });
export const ParameterKurz = z.looseObject({
  ok: z.literal(true).optional(),
  stand: Ganz,
  variablen: z.array(z.looseObject({ name: z.string(), ausdruck: z.string(), wert: Zahl.optional(), fehler: z.string().optional(), bezuege: Ganz.optional() })),
  geaendert: Texte.optional(),
  entfernt: z.string().optional(),
  warnungen: Texte.optional(),
});
export const BaugruppeKurz = z.looseObject({
  ok: z.literal(true).optional(),
  stand: Ganz,
  komponenten: z.array(z.looseObject({ id: z.string(), name: z.string(), objekte: Texte.optional(), instanzen: Ganz.optional() })).optional(),
  gelenke: z.array(z.looseObject({ id: z.string(), name: z.string(), art: z.string(), a: z.string(), b: z.string(), wert: Zahl })).optional(),
  explosion: z.looseObject({ art: z.string(), faktor: Zahl, teile: Ganz }).optional(),
  stueckliste: z.looseObject({ teileGesamt: Ganz, volumenGesamtCm3: Zahl, masseGesamtG: Zahl.nullable().optional(), positionen: z.array(z.looseObject({ pos: Ganz, name: z.string(), anzahl: Ganz })) }).optional(),
  neu: z.array(ObjektOderId).optional(),
  geaendert: z.array(ObjektOderId).optional(),
  entfernt: Texte.optional(),
  daten: z.record(z.string(), z.unknown()).optional(),
});
