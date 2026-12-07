// reiner Taschenplan. Seit 0.8.6 (druckerfrei) ohne Druckerprofil: Spiel (auf den Ø), Luft über dem Magneten
// und Decke über einer eingeschlossenen Tasche sind Parameter mit Startwert (daten/startwerte.ts); Höhen gelten wie
// eingegeben (kein Schichtraster). Die Pause gehört bei Z = Oberkante Tasche (in Drucklage) – im Slicer setzen.
import type { Magnet } from "../daten/magnete.ts";
import { STARTWERTE } from "../api/daten.ts";
import { komma, tr } from "../api/sprache.ts";
export type MagnetArt = "eingeschlossen" | "kleben" | "pressen";
export const MAGNET_ARTEN = ["eingeschlossen", "kleben", "pressen"] as const;
const glatt = (v: number) => Math.round(v * 1e9) / 1e9;

// Startwerte je Art: Spiel auf den Ø (Reserve + Lochzugabe 0,2) und Luft über dem Magneten (offen: über der Magnethöhe,
// eingeschlossen: über Magnethöhe + Toleranz – dort, wo die Brücke hängt)
export const SPIEL_START: Readonly<Record<MagnetArt, number>> = Object.freeze({ ...STARTWERTE.magnet.spiel });
export const LUFT_START: Readonly<Record<MagnetArt, number>> = Object.freeze({ ...STARTWERTE.magnet.luftOffen, eingeschlossen: STARTWERTE.hoehe.magnetLuft });
export const DECKE_START = STARTWERTE.hoehe.magnetDecke; // 0,4 über einer eingeschlossenen Tasche
export const BODEN_MIN = STARTWERTE.hoehe.magnetDecke; // 0,4 Material unter der Tasche (zwei Schichten 0,2)
export const SOCKEL_BODEN = STARTWERTE.hoehe.restboden; // 0,6 unter der Tasche, wenn ein Sockel angesetzt wird
export const LUFT_MIN = 0.1; // eingeschlossen: so viel Luft muss über Magnet + Toleranz bleiben (Brücke hängt durch)
export const WAND_START = STARTWERTE.grenze.wand; // 0,9 Mindestwand um die Tasche (Ecken einrücken, Sockel)

export interface MagnetPlanEingabe {
  magnet: Magnet; art: MagnetArt; zFlaeche: number;
  spiel: number; luft: number; decke: number;
  achseSenkrecht?: boolean; flaecheUnten?: boolean;
}
export interface MagnetPlan {
  magnet: Magnet; art: MagnetArt; d: number; tiefe: number; abdeckung: number; oben: number; unten: number;
  spiel: number; luft: number; roheLichteHoehe: number; mindestDicke: number;
  pause: { z: number } | null; // Z der Oberkante Tasche in Drucklage (Pause davor im Slicer setzen)
  warnungen: string[];
}
export function magnetPlan(e: MagnetPlanEingabe): MagnetPlan {
  const m = e.magnet, warnungen: string[] = [];
  if (!(Number.isFinite(e.zFlaeche) && e.zFlaeche > 0)) throw new Error(tr("Körperdicke muss positiv sein"));
  if (!MAGNET_ARTEN.includes(e.art)) throw new Error(tr("Unbekannte Taschenart"));
  if (e.achseSenkrecht === false) throw new Error(tr("Magnettaschen benötigen im MVP eine waagrechte ebene Fläche; eingeschlossen nur senkrechte Achse in Druckstellung"));
  if (!(Number.isFinite(e.spiel) && e.spiel >= -0.5 && e.spiel <= 2)) throw new Error(tr("Spiel muss zwischen −0,5 und 2 mm liegen"));
  if (!(Number.isFinite(e.luft) && e.luft >= 0 && e.luft <= 3)) throw new Error(tr("Luft muss zwischen 0 und 3 mm liegen"));
  const eingeschlossen = e.art === "eingeschlossen";
  if (eingeschlossen && e.luft < LUFT_MIN - 1e-9) throw new Error(tr`Luft über dem Magneten mindestens ${komma(String(LUFT_MIN))} mm – sonst drückt die Brücke auf den Magneten`);
  if (eingeschlossen && !(Number.isFinite(e.decke) && e.decke >= 0.2 && e.decke <= 5)) throw new Error(tr("Decke muss zwischen 0,2 und 5 mm liegen"));
  const d = glatt(m.d + e.spiel);
  const c = eingeschlossen ? e.decke : 0;
  const tiefe0 = glatt(eingeschlossen ? m.h + m.toleranz + e.luft : m.h + e.luft);
  // Planmaße oben/unten entlang der auswärts gerichteten Fügenormale (unabhängig davon, ob die Fläche beim Druck unten liegt)
  const oben = glatt(e.zFlaeche - c);
  const unten = glatt(oben - tiefe0);
  const tiefe = glatt(oben - unten);
  const mindestDicke = glatt(BODEN_MIN + tiefe + c);
  if (unten < BODEN_MIN - 1e-6) throw Object.assign(new Error(tr`Mindestdicke ${komma(mindestDicke.toFixed(2))} mm nötig; Körper zu dünn – kleben oder stärkeres Teil wählen`), { mindestdicke: true }); // befehl.ts erkennt sie daran (nicht am Text)
  const roheLichteHoehe = glatt(tiefe - m.h - m.toleranz);
  // Oberkante der Tasche in Drucklage: liegt die Fügefläche beim Druck unten, zählt der Abstand von der Fläche aus
  const druckOben = e.flaecheUnten ? glatt(e.zFlaeche - unten) : oben;
  if (m.ungeprueft) warnungen.push(tr("Magnetdaten ungeprüft: Temperatur, Toleranz und Polung prüfen"));
  return { magnet: m, art: e.art, d, tiefe, abdeckung: glatt(e.zFlaeche - oben), oben, unten, spiel: e.spiel, luft: e.luft, roheLichteHoehe, mindestDicke, warnungen, pause: eingeschlossen ? { z: druckOben } : null };
}
