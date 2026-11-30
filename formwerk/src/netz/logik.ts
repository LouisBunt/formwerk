// Anfragen an den Netz-Kern: dieselbe Logik im Worker (worker.ts) und direkt in Node (dienst.ts, Tests).
// Eingänge werden nie verändert (Szenen-Netze sind geteilt und unveränderlich); Ergebnisse sind neue Arrays, die der
// Worker an die Oberfläche überträgt (transfer).

import { inGefuehrt } from "../befehle/fassung.ts";
import { anzeigeNetz } from "./anzeigenetz.ts";
import { type ManifoldModul, manifoldMasse, netzBoolean, netzEbenenSchnitt } from "./manifold.ts";
import { aufbereiten, laengenPruefen, pruefen } from "./netz.ts";
import { reparieren } from "./reparatur.ts";
import type { AnzeigeNetz, BooleanNetzArt, NetzBericht, NetzDaten, NetzEbene, NetzOperand, NetzPruefung, ReparaturBericht } from "./typen.ts";
import { schalenVereinen, type ZerlegerErgebnis, zerlegenRechnen } from "../zerleger/ausfuehren.ts";
import type { ZerlegerPlan } from "../zerleger/plan.ts";
import type { UmwandelnOptionen } from "../umwandeln/analyse.ts";
import { type UmwandelnErgebnis, umwandelnRechnen } from "../umwandeln/rechnen.ts";
import { tr } from "../sprache/sprache.ts";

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

const puffer = (...n: (NetzDaten | null)[]) => n.flatMap((x) => (x ? [x.positionen.buffer, x.indizes.buffer] : [])) as ArrayBuffer[];

// `fortschritt` (1.1, bisher nur „umwandeln“): Anteil 0…1 und Schritt; wirft er, endet die Rechnung (Abbruch)
export async function ausfuehren<A extends NetzArt>(
  art: A, d: NetzAnfragen[A], modul: () => Promise<ManifoldModul>, fortschritt?: (anteil: number, text: string) => void,
): Promise<{ ergebnis: NetzErgebnisse[A]; transfer: ArrayBuffer[] }> {
  const fertig = <B extends NetzArt>(ergebnis: NetzErgebnisse[B], transfer: ArrayBuffer[] = []) => ({ ergebnis, transfer }) as unknown as { ergebnis: NetzErgebnisse[A]; transfer: ArrayBuffer[] };
  switch (art) {
    case "anlegen": {
      const a = d as NetzAnfragen["anlegen"];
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
  }
  throw new Error(inGefuehrt() ? tr`Unbekannte Anfrage an die Rechnung mit STL-Teilen: ${String(art)}` : WERKSTATT_TEXTE.unbekannt(String(art)));
}
