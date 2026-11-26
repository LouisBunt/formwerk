// Der Zustand der Erstwahl für sich – die Tastatur (app/tastatur.ts rahmenModal) liest ihn, ohne das Regal
// (plugins/regal.ts) samt Zellen zu laden.

import { signal } from "@preact/signals";
import type { PluginEintrag } from "../plattform.ts";

export interface Erstwahl {
  readonly liste: readonly PluginEintrag[];
  readonly fertig: () => void;
}
/** Steht eine Erstwahl offen? Das Fenster (app/ui/Erstwahl.tsx) zeigt sie, bis sie übernommen ist. */
export const erstwahl = signal<Erstwahl | null>(null);
