// Anfragen an den Netz-Kern: dieselbe Logik im Worker (worker.ts) und direkt in Node (dienst.ts, Tests).
// Eingänge werden nie verändert (Szenen-Netze sind geteilt und unveränderlich); Ergebnisse sind neue Arrays, die der
// Worker an die Oberfläche überträgt (transfer).

import { inGefuehrt } from "../befehle/fassung.ts";
import { anzeigeNetz } from "./anzeigenetz.ts";
import { type ManifoldModul, manifoldMasse, netzBoolean, netzEbenenSchnitt } from "./manifold.ts";
import { aufbereiten, laengenPruefen, pruefen } from "./netz.ts";
import { type DruckfertigBericht, type DruckfertigOptionen, druckfertigRechnen, vorlageMessen } from "./druckfertig.ts";
import { reparieren } from "./reparatur.ts";
import { type AnzeigeNetz, type BooleanNetzArt, fehlerDaten, type NetzBericht, type NetzDaten, type NetzEbene, type NetzFehlerDaten, type NetzOperand, type NetzPruefung, type ReparaturBericht } from "./typen.ts";
import { schalenVereinen, type ZerlegerErgebnis, zerlegenRechnen } from "../zerleger/ausfuehren.ts";
import type { ZerlegerPlan } from "../zerleger/plan.ts";
import { type SchaleErgebnis, type SchalePlan, schaleVorbereiten, type SchaleVorbereitung, schaleZerlegenStueckweise } from "../zerleger/schale.ts";
import type { UmwandelnOptionen } from "../umwandeln/analyse.ts";
import { type UmwandelnErgebnis, umwandelnRechnen } from "../umwandeln/rechnen.ts";
import { tr } from "../sprache/sprache.ts";
import type { KontrollKaefig, SubdStufe } from "../freiform/typen.ts";
import { workerFreiformBoolesch, workerFreiformNeuVernetzen, workerFreiformSubd, workerFreiformVereinfachen } from "../freiform/worker-helfer.ts";

// Die Werkstatt behält ihr Wort, „Geführt“ sagt es in Alltagssprache (befehle/fassung.ts) – der Wächter für die
// Alltagssprache liest diese Konstante nicht
const WERKSTATT_TEXTE = { unbekannt: (art: string) => tr`Unbekannte Netz-Anfrage: ${art}` } as const;

export interface NetzAnfragen {
  // Dreiecke übernehmen: exakt verschweißen, aufräumen, prüfen. Ohne indizes: Dreieckssuppe.
  anlegen: { positionen: Float32Array; indizes?: Uint32Array };
  pruefen: { netz: NetzDaten };
  reparieren: { netz: NetzDaten; toleranz?: number };
  // koerper[i]: Eingang i ist ein tessellierter Körper (nah verschweißen erlaubt)
  boolean: { art: BooleanNetzArt; operanden: NetzOperand[]; koerper?: boolean[] };
  schneiden: { netz: NetzDaten; ebene: NetzEbene };
  anzeige: { netz: NetzDaten; winkel?: number };
  masse: { netz: NetzDaten };
  zerlegen: { netz: NetzDaten; plan: ZerlegerPlan; koerper?: boolean }; // STL-Zerleger (0.95): Weltnetz + Plan
  schalen: { netz: NetzDaten; koerper?: boolean }; // 1.2 Zerleger: Schalen, die sich durchdringen, vor dem Planen vereinen
  umwandeln: { netz: NetzDaten; optionen: UmwandelnOptionen & { vorschau?: boolean } }; // 0.96 STL → Körper: BREP-Text
  // Rüstung druckfertig: prüfen, Innenteile, verdicken, Wand messen. massstab ≠ 1: erst ins Weltmaß (wie bei „vorlage“)
  druckfertig: { netz: NetzDaten; optionen: DruckfertigOptionen; massstab?: number };
  // 1.2 Zerleger, offene Fläche (zerleger/schale.ts): Weltnetz verschweißen und vermessen, dann nach Plan zuschneiden
  schaleVorbereiten: { netz: NetzDaten; name: string };
  schaleZuschnitt: { vorbereitung: SchaleVorbereitung; plan: SchalePlan };
  // Druckfertig, Vorwahl der Richtung: Anteil der Vorlage unter der Mindestwand (Stichprobe, druckfertig.ts vorlageMessen).
  // massstab ≠ 1: das Netz erst ins Weltmaß bringen (wie netzImWeltmass – hier, damit auch das nicht im Hauptthread rechnet)
  vorlage: { netz: NetzDaten; mindest: number; massstab?: number };
  // 1.6 Freiform: schwere Operationen (SubD ab Stufe 3, Neuvernetzen, Vereinfachen, Boolesch) im Worker
  freiformSubd: { kaefig: KontrollKaefig; stufe: SubdStufe };
  freiformNeuVernetzen: { netz: NetzDaten; zielKantenLaengeMm: number; iterationen?: number };
  freiformVereinfachen: { netz: NetzDaten; zielDreiecke?: number; faktor?: number };
  freiformBoolesch: { art: BooleanNetzArt; operanden: NetzOperand[]; koerper?: boolean[] };
}
export interface NetzErgebnisse {
  anlegen: { netz: NetzDaten; bericht: NetzBericht };
  pruefen: NetzPruefung;
  reparieren: { netz: NetzDaten; bericht: ReparaturBericht };
  boolean: { netz: NetzDaten; pruefung: NetzPruefung };
  schneiden: { oben: NetzDaten | null; unten: NetzDaten | null };
  anzeige: AnzeigeNetz;
  masse: { volumen: number; flaeche: number; geschlecht: number };
  zerlegen: ZerlegerErgebnis;
  schalen: { netz: NetzDaten | null; doppelt: number }; // netz null: nichts zu vereinen
  umwandeln: UmwandelnErgebnis;
  druckfertig: { netz: NetzDaten; bericht: DruckfertigBericht };
  schaleVorbereiten: SchaleVorbereitung;
  schaleZuschnitt: SchaleErgebnis;
  vorlage: { anteil: number | null; dreiecke: number }; // anteil null: nicht messbar (nur ein Hinweis, nie ein Fehler)
  freiformSubd: { netz: NetzDaten };
  freiformNeuVernetzen: { netz: NetzDaten; pruefung: NetzPruefung };
  freiformVereinfachen: { netz: NetzDaten; pruefung: NetzPruefung };
  freiformBoolesch: { netz: NetzDaten; pruefung: NetzPruefung };
}
export type NetzArt = keyof NetzAnfragen;

// Fortschritt des Workers gedrosselt (1.1): derselbe Schritt (gleicher Text) höchstens alle `ms`, ein neuer Schritt und
// das Ende (Anteil 1) sofort – sonst verschluckte die Drossel kurze Schritte („Körper aufbauen“), und der alte stünde
// noch, während längst der nächste rechnet. `uhr` nur für Tests.
export function fortschrittDrossel(senden: (anteil: number, text: string) => void, ms = 100, uhr: () => number = () => performance.now()): (anteil: number, text: string) => void {
  let zuletzt = -Infinity, schritt: string | null = null;
  return (anteil, text) => {
    const jetzt = uhr();
    if (text === schritt && anteil < 1 && jetzt - zuletzt < ms) return;
    zuletzt = jetzt;
    schritt = text;
    senden(anteil, text);
  };
}

// Netz mal Maßstab (wie umwandeln/ablauf.ts netzImWeltmass, aber im Worker und ohne Zwischenspeicher); neu verschweißen:
// gerundet können zwei fast gleiche Punkte zusammenfallen
function insWeltmass(n: NetzDaten, massstab = 1): NetzDaten {
  if (massstab === 1) return n;
  if (!(Number.isFinite(massstab) && massstab > 0)) throw new Error(tr("Der Maßstab muss eine positive Zahl sein"));
  const p = new Float32Array(n.positionen.length);
  for (let i = 0; i < p.length; i++) p[i] = n.positionen[i] * massstab;
  return aufbereiten(p, n.indizes).netz;
}

const puffer = (...n: (NetzDaten | null)[]) => n.flatMap((x) => (x ? [x.positionen.buffer, x.indizes.buffer] : [])) as ArrayBuffer[];

// `fortschritt` (1.1): Anteil 0…1 und Schritt; wirft er, endet die Rechnung (Abbruch).
// `pause` (1.2): zwischen Rechenschritten der Rechnungen, die in Schritten laufen („schaleZuschnitt“, „vorlage“). Im Worker
// nichts (dort beendet ein Abbruch den ganzen Worker); direkt in Node eine Runde der Ereignisschleife, die bei einem Abbruch
// wirft (dienst.ts) – so bleibt auch ohne Worker die Oberfläche bedienbar und ein Abbruch greift.
export async function ausfuehren<A extends NetzArt>(
  art: A, d: NetzAnfragen[A], modul: () => Promise<ManifoldModul>, fortschritt?: (anteil: number, text: string) => void, pause: () => Promise<void> = async () => {},
): Promise<{ ergebnis: NetzErgebnisse[A]; transfer: ArrayBuffer[] }> {
  const fertig = <B extends NetzArt>(ergebnis: NetzErgebnisse[B], transfer: ArrayBuffer[] = []) => ({ ergebnis, transfer }) as unknown as { ergebnis: NetzErgebnisse[A]; transfer: ArrayBuffer[] };
  switch (art) {
    case "anlegen": {
      const a = d as NetzAnfragen["anlegen"];
      // Suppe (STL) wird voll verschweißt; ein schon repariertes Netz (Kopie, Einfügen, Laden) behält seine
      // aufgetrennten Kanten – aufbereiten() schweißt keine Punkte mit dichtem Fächer zu einer Mehrfachkante
      const { netz, aufbereitung } = aufbereiten(a.positionen, a.indizes);
      return fertig<"anlegen">({ netz, bericht: { ...pruefen(netz), aufbereitung } }, puffer(netz));
    }
    case "pruefen": {
      const a = d as NetzAnfragen["pruefen"];
      laengenPruefen(a.netz.positionen, a.netz.indizes);
      return fertig<"pruefen">(pruefen(a.netz));
    }
    case "reparieren": {
      const a = d as NetzAnfragen["reparieren"];
      const r = reparieren(a.netz, { toleranz: a.toleranz });
      return fertig<"reparieren">(r, puffer(r.netz));
    }
    case "boolean": {
      const a = d as NetzAnfragen["boolean"];
      const netz = netzBoolean(await modul(), a.art, a.operanden, a.koerper);
      return fertig<"boolean">({ netz, pruefung: pruefen(netz) }, puffer(netz));
    }
    case "schneiden": {
      const a = d as NetzAnfragen["schneiden"];
      const r = netzEbenenSchnitt(await modul(), a.netz, a.ebene);
      return fertig<"schneiden">(r, puffer(r.oben, r.unten));
    }
    case "anzeige": {
      const a = d as NetzAnfragen["anzeige"];
      const r = anzeigeNetz(a.netz, a.winkel);
      return fertig<"anzeige">(r, [r.positionen.buffer, r.normalen.buffer, r.indizes.buffer, r.kanten.buffer] as ArrayBuffer[]);
    }
    case "masse": {
      const a = d as NetzAnfragen["masse"];
      return fertig<"masse">(manifoldMasse(await modul(), a.netz));
    }
    case "zerlegen": {
      const a = d as NetzAnfragen["zerlegen"];
      const r = zerlegenRechnen(await modul(), a.netz, a.plan, { koerper: a.koerper });
      return fertig<"zerlegen">(r, r.teile.flatMap((t) => puffer(t.netz)));
    }
    case "schalen": {
      const a = d as NetzAnfragen["schalen"];
      const r = schalenVereinen(await modul(), a.netz, { koerper: a.koerper });
      return fertig<"schalen">(r, puffer(r.netz));
    }
    case "umwandeln": {
      const a = d as NetzAnfragen["umwandeln"];
      return fertig<"umwandeln">(umwandelnRechnen(a.netz, { ...a.optionen, fortschritt }));
    }
    case "druckfertig": {
      const a = d as NetzAnfragen["druckfertig"];
      const r = druckfertigRechnen(insWeltmass(a.netz, a.massstab), a.optionen, fortschritt);
      return fertig<"druckfertig">(r, puffer(r.netz));
    }
    case "schaleVorbereiten": {
      const a = d as NetzAnfragen["schaleVorbereiten"];
      const r = schaleVorbereiten(a.netz, a.name, fortschritt);
      return fertig<"schaleVorbereiten">(r, puffer(r.netz));
    }
    case "schaleZuschnitt": {
      const a = d as NetzAnfragen["schaleZuschnitt"];
      const r = await schaleZerlegenStueckweise(a.vorbereitung, a.plan, { pause, fortschritt });
      return fertig<"schaleZuschnitt">(r, r.teile.flatMap((t) => puffer(t.netz)));
    }
    case "vorlage": {
      const a = d as NetzAnfragen["vorlage"];
      fortschritt?.(0, tr("Wand der Vorlage messen"));
      await pause();
      const n = insWeltmass(a.netz, a.massstab);
      const anteil = vorlageMessen({ positions: n.positionen, indices: n.indizes }, a.mindest);
      fortschritt?.(1, tr("Wand der Vorlage messen"));
      return fertig<"vorlage">({ anteil, dreiecke: n.indizes.length / 3 });
    }
    case "freiformSubd": {
      const a = d as NetzAnfragen["freiformSubd"];
      const netz = workerFreiformSubd(a.kaefig, a.stufe);
      return fertig<"freiformSubd">({ netz }, puffer(netz));
    }
    case "freiformNeuVernetzen": {
      const a = d as NetzAnfragen["freiformNeuVernetzen"];
      const netz = workerFreiformNeuVernetzen(a.netz, a.zielKantenLaengeMm, a.iterationen);
      return fertig<"freiformNeuVernetzen">({ netz, pruefung: pruefen(netz) }, puffer(netz));
    }
    case "freiformVereinfachen": {
      const a = d as NetzAnfragen["freiformVereinfachen"];
      const netz = workerFreiformVereinfachen(a.netz, a.zielDreiecke, a.faktor);
      return fertig<"freiformVereinfachen">({ netz, pruefung: pruefen(netz) }, puffer(netz));
    }
    case "freiformBoolesch": {
      const a = d as NetzAnfragen["freiformBoolesch"];
      const netz = workerFreiformBoolesch(await modul(), a.art, a.operanden, a.koerper);
      return fertig<"freiformBoolesch">({ netz, pruefung: pruefen(netz) }, puffer(netz));
    }
  }
  throw new Error(inGefuehrt() ? tr`Unbekannte Anfrage an die Rechnung mit STL-Teilen: ${String(art)}` : WERKSTATT_TEXTE.unbekannt(String(art)));
}

// ── Nachrichten zwischen Oberfläche und Worker (worker.ts, dienst.ts) ──
export interface NetzNachricht {
  id: number;
  art: NetzArt;
  daten: NetzAnfragen[NetzArt];
  gefuehrt?: boolean; // Anordnung „Geführt“ im Fenster: Meldungen in Alltagssprache (befehle/fassung.ts)
}
export type NetzAntwort = { id: number; ok: true; ergebnis: unknown } | { id: number; ok: false; fehler: NetzFehlerDaten } | { id: number; fortschritt: number; text: string };

// Eine Anfrage im Worker bearbeiten: Fortschritt gedrosselt (je Schritt höchstens alle `ms`), Ergebnis mit Übertragung
// seiner Arrays (transfer, keine Kopie), Fehler als Daten. Getrennt von worker.ts, damit Tests denselben Ablauf in einem
// Node-Thread fahren können (scripts/netz-worker-schale-test.ts).
export async function nachrichtBearbeiten(
  n: NetzNachricht, modul: () => Promise<ManifoldModul>, senden: (antwort: NetzAntwort, transfer?: ArrayBuffer[]) => void, ms = 100,
): Promise<void> {
  const { id } = n;
  const fortschritt = fortschrittDrossel((anteil, text) => senden({ id, fortschritt: anteil, text }), ms);
  try {
    const { ergebnis, transfer } = await ausfuehren(n.art, n.daten, modul, fortschritt);
    senden({ id, ok: true, ergebnis }, transfer);
  } catch (e) {
    senden({ id, ok: false, fehler: fehlerDaten(e) });
  }
}
