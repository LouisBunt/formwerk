// Felder für Zugaben und Spiele: Was früher das Druckerprofil lieferte, ist ein normaler Parameter mit
// Startwert (daten/startwerte.ts). Spiele stehen im Panel-Abschnitt „Passung“, Zugaben unter „Zugaben“ – beide
// eingeklappt (Werte in der Info), aufgeklappt gemerkt (Einstellung abschnitteOffen, ReglerPanel.tsx).
// Die Feld-Ids sind zugleich die Parameternamen der Erzeuger (zugabeLoch …) und die Fern-Kurzschrift („zugabeLoch=0.3“).

import type { Zugabe } from "../daten/normteile.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import type { Feld } from "./rahmen.ts";
import { komma, tr } from "../sprache/sprache.ts";

export const ABSCHNITT_PASSUNG = tr("Passung");
export const ABSCHNITT_ZUGABEN = tr("Zugaben");
// eingeklappt, solange der Nutzer sie nicht aufklappt
export const EINKLAPPBAR: readonly string[] = Object.freeze([ABSCHNITT_PASSUNG, ABSCHNITT_ZUGABEN]);

export const ZUGABE_FELD: Readonly<Record<keyof Zugabe, { id: string; name: string }>> = Object.freeze({
  loch: { id: "zugabeLoch", name: tr("Loch") },
  kopf: { id: "zugabeKopf", name: tr("Senkung") },
  kopfTiefe: { id: "zugabeKopfTiefe", name: tr("Senkungstiefe") },
  sechskant: { id: "zugabeSechskant", name: tr("Sechskant") },
  mutterTiefe: { id: "zugabeMutterTiefe", name: tr("Muttertiefe") },
  einschmelz: { id: "zugabeEinschmelz", name: tr("Einschmelz") },
  kernloch: { id: "zugabeKernloch", name: tr("Kernloch") },
  opferschicht: { id: "zugabeOpferschicht", name: tr("Opferschicht") },
});
export const ZUGABE_GRENZEN: readonly [number, number] = [-1, 2];

// Ein Zugabe-Feld fürs Panel (Abschnitt „Zugaben“), mit Startwert
export function zugabeFeld(name: keyof Zugabe, wert?: number): Feld {
  const f = ZUGABE_FELD[name];
  return {
    id: f.id, name: f.name, einheit: "mm", ort: "seite", abschnitt: ABSCHNITT_ZUGABEN,
    min: name === "opferschicht" ? 0 : ZUGABE_GRENZEN[0], max: ZUGABE_GRENZEN[1], schritt: 0.05,
    startwert: STARTWERTE.zugabe[name], ...(wert !== undefined && { wert }),
  };
}

// Ein Spiel-Feld fürs Panel (Abschnitt „Passung“), mit Startwert
export function spielFeld(id: string, name: string, startwert: number, min: number, max: number, schritt = 0.05): Feld {
  return { id, name, einheit: "mm", ort: "seite", abschnitt: ABSCHNITT_PASSUNG, min, max, schritt, startwert };
}

// Zahl kurz und deutsch („0,25“)
export const mmText = (x: number): string => komma(String(Math.round(x * 1000) / 1000));
