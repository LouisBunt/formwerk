// Symbole der Objekte in Outliner und Szenenbaum (Seiten.tsx). Maß-Objekte zeigen ihre Art: Ø Durchmesser,
// R Radius, ∠ Winkel, ⟷ Länge, ↔ Abstand zweier Flächen bzw. Kanten, ⤢ Abstand zweier Punkte.
import type { SzObjekt } from "../../szene/szene.ts";
import { tr } from "../../sprache/sprache.ts";

export const ICON: Record<string, string> = { koerper: "◼", kurve: "⟋", flaeche: "▱", ebene: "▭", instanz: "⧉", mass: "↔", netz: "△", skizze: "✎" };

const MASS_SYMBOL = { abstand: "↔", durchmesser: "⌀", radius: "R", laenge: "⟷", winkel: "∠" } as const;
const MASS_TITEL = { abstand: tr("Abstand"), durchmesser: tr("Durchmesser"), radius: tr("Radius"), laenge: tr("Länge"), winkel: tr("Winkel") } as const;

export function objektSymbol(o: SzObjekt): { zeichen: string; titel?: string } {
  if (o.art !== "mass") return { zeichen: ICON[o.art] ?? "·" };
  const punkte = o.ziele.every((z) => z.punkt && z.tag === undefined);
  if (punkte) return { zeichen: "⤢", titel: tr("Maß: Abstand zweier Punkte (nur Anzeige)") };
  return { zeichen: MASS_SYMBOL[o.massArt], titel: tr`Maß: ${MASS_TITEL[o.massArt]}` };
}
