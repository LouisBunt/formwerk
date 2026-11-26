// Öffentliche Fläche für Erzeuger-Plugins – die eine Anmeldung: Erzeuger, Befehle, Skript-Hilfe und Tasten in einem Aufruf.
// Nur Re-Exporte. Erzeuger importieren aus dem Kern ausschließlich über src/api/ (scripts/grenze-test.ts, docs/plugins.md#was-im-kern-bleibt).

export { registriere } from "../plugins/anmeldung.ts";
export type { Abmelden } from "../plugins/anmeldung.ts";
