// Rezept-Regal der Oberfläche (F12 F5): der Preload liefert die Dateien im Nutzerordner (electron/rezepte-regal.cjs), die
// Prüfung der Rezepte macht fern/methoden-rezept.ts (regalAus). Ohne Preload (reiner Browser) gibt es kein Regal.

import { type RegalLeser, regalAus, regalSetzen } from "../fern/methoden-rezept.ts";

export function plattformRegal(): RegalLeser | undefined {
  const f = typeof window === "undefined" ? undefined : window.formwerk;
  if (!f?.regalListe || !f.regalLesen || !f.regalSchreiben) return undefined;
  return regalAus({ liste: () => f.regalListe!(), lesen: (id) => f.regalLesen!(id), schreiben: (id, text, ueb) => f.regalSchreiben!(id, text, ueb) });
}

export function regalEinrichten(): void {
  regalSetzen(plattformRegal());
}
