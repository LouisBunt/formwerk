import type { Befehl } from "../../befehle/register.ts";
import { ausfuehrungSetzen } from "../../befehle/register.ts";
import { erzeugerAusfuehrung } from "../ablauf.ts";
import { erzeugerAnmelden, erzeugerDef } from "../registry.ts";
import type { ErzeugerDef, Fragen } from "../typen.ts";
import { VaseSchema, VASE_VORGABEN, vaseProfil, type VaseParameter, type VasePlan } from "../../vase/profil.ts";
import { vaseBauen } from "./bauen.ts";

export const VASE_BEFEHL = "erzeuger.vase";
export const VASE_KATALOG: Befehl = {
  id: VASE_BEFEHL, name: "Vase", gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "♧",
  suchbegriffe: ["vase", "vasenmodus", "spiralvase", "drehkörper", "rotationskörper", "gefäß"],
  beschreibung: "Fuß, Bauch, Hals und Lippe als glattes Drehprofil – ein Vollkörper, der sich als Spiralvase drucken lässt",
};
// Grenzen der Maße (F13: kein Bauraum mehr, nur die Bereiche des Schemas)
const MASS_MAX = 500;
export function vaseFragen(p: VaseParameter): Fragen {
  return {
    hinweis: "Vase – Regler ändern, Enter übernimmt den Vollkörper",
    felder: [
      ...(["fuss", "bauch", "hals", "lippe"] as const).map((id, i) => ({ id, name: ["Fuß", "Bauch", "Hals", "Lippe"][i], art: "regler" as const, ort: "seite" as const, abschnitt: "Profil", min: .15, max: 1, schritt: .01, wert: p[id] })),
      ...(["hoehe", "durchmesser"] as const).map((id, i) => ({ id, name: ["Höhe", "Ø"][i], art: "regler" as const, ort: "seite" as const, abschnitt: "Maße", einheit: "mm" as const, min: 1, max: MASS_MAX, schritt: 1, wert: p[id] })),
    ],
    info: [
      { name: "Profil", wert: "Fuß / Bauch / Hals / Lippe: Anteil des Nenn-Ø an 0 / 42 / 82 / 100 % der Höhe" },
      { name: "Slicer", wert: "Spiralvase aktivieren; Boden und offene Oberseite im Slicer einstellen" },
    ],
  };
}
export const VASE: ErzeugerDef<VaseParameter, VasePlan> = {
  // Plan §1.3 Nr. 5: Pakete ab W3 zeigen die Vorschau über die echte Liste (G4)
  art: "vase", version: 1, befehl: VASE_BEFEHL, name: "Vase", schema: VaseSchema, mehrteilVorschau: true,
  masse: { x: { param: "durchmesser", faktor: 1 }, y: { param: "durchmesser", faktor: 1 }, z: { param: "hoehe", faktor: 1 } }, // F13 A5
  vorgaben: () => ({ ...VASE_VORGABEN }),
  plan: (p) => {
    const gelesen = VaseSchema.safeParse(p);
    if (!gelesen.success) return { ok: false, fehler: gelesen.error.issues[0].message, feld: String(gelesen.error.issues[0].path[0]) };
    const plan = vaseProfil(gelesen.data);
    return { ok: true, plan, info: [{ name: "Vollkörper", wert: `${(plan.volumen / 1000).toLocaleString("de-DE", { maximumFractionDigits: 2 })} cm³ · erst im Slicer aushöhlen` }] };
  },
  bauen: vaseBauen, fragen: vaseFragen,
};
export function vaseAnmelden(): void {
  if (!erzeugerDef("vase")) erzeugerAnmelden(VASE);
  ausfuehrungSetzen(VASE_BEFEHL, erzeugerAusfuehrung(VASE));
}
