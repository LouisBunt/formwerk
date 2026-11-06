// Symbole der Objekte in Outliner und Szenenbaum (Seiten.tsx). Maß-Objekte (F11 B3) zeigen ihre Art: Ø Durchmesser,
// R Radius, ∠ Winkel, ⟷ Länge, ↔ Abstand zweier Flächen bzw. Kanten, ⤢ Abstand zweier Punkte.
import type { SzObjekt } from "../../szene/szene.ts";

export const ICON: Record<string, string> = { koerper: "◼", kurve: "⟋", flaeche: "▱", ebene: "▭", instanz: "⧉", mass: "↔", netz: "△", skizze: "✎" };

const MASS_SYMBOL = { abstand: "↔", durchmesser: "⌀", radius: "R", laenge: "⟷", winkel: "∠" } as const;
const MASS_TITEL = { abstand: "Abstand", durchmesser: "Durchmesser", radius: "Radius", laenge: "Länge", winkel: "Winkel" } as const;

export function objektSymbol(o: SzObjekt): { zeichen: string; titel?: string } {
  if (o.art !== "mass") return { zeichen: ICON[o.art] ?? "·" };
  const punkte = o.ziele.every((z) => z.punkt && z.tag === undefined);
  if (punkte) return { zeichen: "⤢", titel: "Maß: Abstand zweier Punkte (nur Anzeige)" };
  return { zeichen: MASS_SYMBOL[o.massArt], titel: `Maß: ${MASS_TITEL[o.massArt]}` };
}
