// Öffentliche Fläche für Erzeuger-Plugins – Befehle: Katalogeintrag, Rahmen (Felder, Fragen, Antworten), Zugaben, Vorschau.
// Angemeldet wird über api/plugin.ts.
// Nur Re-Exporte. Erzeuger importieren aus dem Kern ausschließlich über src/api/ (scripts/grenze-test.ts, docs/plugins.md#was-im-kern-bleibt).

export { meldung, starten } from "../befehle/rahmen.ts";
export type { Feld, InfoZeile, Kontext, Punkt, WahlGruppe, WahlOption } from "../befehle/rahmen.ts";
export type { Befehl } from "../befehle/register.ts";
export { Vorschau } from "../befehle/vorschau.ts";
export { ABSCHNITT_PASSUNG, spielFeld, zugabeFeld } from "../befehle/zugaben.ts";
