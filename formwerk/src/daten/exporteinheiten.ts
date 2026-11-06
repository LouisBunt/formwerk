// Exporteinheiten (G15 starre Einheiten im Plan „Ideen 1–10“; F13 D3: früher „Druckeinheiten“ samt Druckhilfen): was
// der Export und das Slicer-Netz im Projekt als EIN Objekt behandeln. Rein, ohne Kern.
//
// Eine Exporteinheit ist starr – sie wird als Ganzes gedreht, abgelegt und angeordnet und landet als ein Objekt im 3MF:
// alle Körper/Netze mit derselben `einheit`-Id (Print-in-Place-Paar, Satz mit gemeinsamer Lage), auch ausgeblendete
// (ein halbes Scharnier druckt man nicht).
// Filter (Export-Pipeline Auswahl → exportEinheiten → Inlay-Regel → Ausgabe, F8 §1.6):
// - mit Auswahl: genau die gewählten Körper/Netze, auch nicht exportierte („Im Export“ aus);
// - ohne Auswahl: alle sichtbaren mit „Im Export“, ohne Inlays (sie liegen in ihrer Tasche – nur gewählt, mit Hinweis);
// - Platzhalter-Stäbe der Armierung (Erzeuger „armierungsstab“, F9) NIE – auch nicht gewählt oder mit „Im Export“ an
//   (Louis 04.11.: Halbzeug, kein Druckteil); stehen sie zur Wahl, nennt ein Hinweis „n Platzhalter nicht exportiert“.
// Flachlage (G15, §1.3 Nr. 8): `oben` = Weltrichtung, die beim Flachlegen nach oben zeigen soll – aus `druckOben`
// des ersten Teils, sonst aus `druckOben` seiner Einlagen (F6a: Stellung, für die die Pause geplant ist).

import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { flachMatrix } from "./ablage.ts";
import type { Einlage } from "./schema.ts";

// Was exportEinheiten von einem Szene-Objekt liest (SzObjekt erfüllt es)
export interface EinheitObjekt {
  id: string;
  art: string;
  name: string;
  sichtbar: boolean;
  druckbar?: boolean;
  platzierung: Matrix4;
  einheit?: string;
  druckOben?: Vec3;
  einlagen?: readonly Einlage[];
  erzeuger?: { art: string };
}

export interface ExportEinheitPlan {
  id: string; // `einheit` oder die Id des Teils, wenn es allein steht
  name: string; // Objektname im 3MF
  teile: string[]; // exportierte Körper/Netze, Reihenfolge der Szene
  oben: Vec3 | null; // Welt-Richtung „oben“ in der Flachlage; null = wie in der Szene
  obenVon: string | null; // Teil, dessen druckOben gilt
}

export interface ExportEinheitenOptionen {
  ids?: readonly string[] | null; // ausdrücklich gewählt; leer/null = alle sichtbaren mit „Im Export“
  inlays?: boolean; // Inlays auch ohne Auswahl (Vorgabe: nein)
}

export interface ExportEinheitenErgebnis {
  einheiten: ExportEinheitPlan[];
  hinweise: string[];
  weggelassen: { id: string; grund: "inlay" | "platzhalter" }[];
}

export const TEIL_ARTEN: readonly string[] = ["koerper", "netz"];
export const istInlay = (o: Pick<EinheitObjekt, "erzeuger">): boolean => o.erzeuger?.art === "inlay";
export const PLATZHALTER_ERZEUGER = "armierungsstab"; // = STAB_ERZEUGER in werkzeuge/armierung.ts (hier ohne Kern-Abhängigkeit)
export const istPlatzhalter = (o: Pick<EinheitObjekt, "erzeuger">): boolean => o.erzeuger?.art === PLATZHALTER_ERZEUGER;
const istTeil = (o: EinheitObjekt) => TEIL_ARTEN.includes(o.art);
const richtung = (m: Matrix4, d: Vec3): Vec3 => [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];
function normiert(v: Vec3): Vec3 | null {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : null;
}

// Lokale Druckrichtung eines Teils: druckOben, sonst die (erste) geplante Stellung seiner Einlagen
export function lokalOben(o: Pick<EinheitObjekt, "druckOben" | "einlagen">): Vec3 | null {
  if (o.druckOben) return o.druckOben;
  return o.einlagen?.find((e) => e.druckOben)?.druckOben ?? null;
}
// … in Welt (Platzierung angewandt, normiert)
export const weltOben = (o: Pick<EinheitObjekt, "druckOben" | "einlagen" | "platzierung">): Vec3 | null => {
  const l = lokalOben(o);
  return l ? normiert(richtung(o.platzierung, l)) : null;
};
// Steht eine Richtung (fast) senkrecht nach oben? (0,5° wie die Achsprüfung der Einlagen)
export const zeigtNachOben = (v: Vec3 | null, cosTol = Math.cos((0.5 * Math.PI) / 180)): boolean => !v || v[2] >= cosTol;
// Drehung einer Einheit in die Flachlage (oben → +Z, kleinster Winkel, G8); null = steht schon so bzw. ohne druckOben
export const stellungsMatrix = (e: Pick<ExportEinheitPlan, "oben">): Matrix4 | null => (e.oben && !zeigtNachOben(e.oben) ? flachMatrix(e.oben, 1) : null);

export function exportEinheiten(objekte: ReadonlyMap<string, EinheitObjekt>, o: ExportEinheitenOptionen = {}): ExportEinheitenErgebnis {
  const hinweise: string[] = [];
  const weggelassen: ExportEinheitenErgebnis["weggelassen"] = [];
  const alle = [...objekte.values()];
  const reihenfolge = new Map(alle.map((x, i) => [x.id, i]));
  const start = new Set<string>();
  const platzhalter = new Set<string>();
  const ohnePlatzhalter = (x: EinheitObjekt) => {
    if (!istPlatzhalter(x)) return true;
    if (!platzhalter.has(x.id)) platzhalter.add(x.id), weggelassen.push({ id: x.id, grund: "platzhalter" });
    return false;
  };

  if (o.ids && o.ids.length) {
    for (const id of o.ids) {
      const x = objekte.get(id);
      if (!x || !TEIL_ARTEN.includes(x.art) || !ohnePlatzhalter(x)) continue;
      start.add(x.id);
    }
  } else {
    const inlays: string[] = [];
    for (const x of alle) {
      if (!istTeil(x) || !x.sichtbar || x.druckbar === false || !ohnePlatzhalter(x)) continue;
      if (istInlay(x) && !o.inlays) {
        inlays.push(x.id);
        weggelassen.push({ id: x.id, grund: "inlay" });
        continue;
      }
      start.add(x.id);
    }
    if (inlays.length) hinweise.push(`${inlays.length === 1 ? "1 Inlay" : `${inlays.length} Inlays`} nicht exportiert – sie liegen in ihrer Tasche; zum Exportieren auswählen`);
  }

  // Starre Einheiten zusammenhalten
  const einheitVon = new Map<string, string>(); // Teil → Einheit
  const glieder = new Map<string, string[]>(); // Einheit → Teile
  const versteckt: string[] = [];
  for (const id of [...start]) {
    const x = objekte.get(id)!;
    const eid = x.einheit ?? id;
    if (glieder.has(eid)) continue;
    const teile = x.einheit ? alle.filter((y) => istTeil(y) && y.einheit === x.einheit && (y.druckbar !== false || start.has(y.id)) && ohnePlatzhalter(y)).map((y) => y.id) : [id];
    for (const t of teile) {
      if (!start.has(t) && !objekte.get(t)!.sichtbar) versteckt.push(objekte.get(t)!.name);
      einheitVon.set(t, eid);
    }
    glieder.set(eid, teile);
  }
  if (platzhalter.size) hinweise.push(`${platzhalter.size} Platzhalter nicht exportiert – Armierungsstäbe sind Halbzeug, kein Druckteil`);
  if (versteckt.length) hinweise.push(`Ausgeblendet, aber Teil einer starren Einheit und darum mit exportiert: ${versteckt.map((n) => `„${n}“`).join(", ")}`);

  const einheiten: ExportEinheitPlan[] = [];
  for (const [eid, teile] of glieder) {
    teile.sort((a, b) => reihenfolge.get(a)! - reihenfolge.get(b)!);
    const erstes = objekte.get(teile[0])!;
    let oben: Vec3 | null = null, obenVon: string | null = null;
    for (const t of teile) {
      const w = weltOben(objekte.get(t)!);
      if (!w) continue;
      if (!oben) (oben = w), (obenVon = t);
      else if (w[0] * oben[0] + w[1] * oben[1] + w[2] * oben[2] < 1 - 1e-6) {
        hinweise.push(`Einheit „${erstes.name}“: Teile mit verschiedener Richtung „oben“ – es gilt die von „${objekte.get(obenVon!)!.name}“`);
        break;
      }
    }
    einheiten.push({ id: eid, name: teile.length > 1 ? `${erstes.name} (+${teile.length - 1})` : erstes.name, teile, oben, obenVon });
  }
  einheiten.sort((a, b) => reihenfolge.get(a.teile[0])! - reihenfolge.get(b.teile[0])!);
  return { einheiten, hinweise, weggelassen };
}
