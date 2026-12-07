// Öffentliche Fläche für Erzeuger-Plugins – Sprache der Oberfläche (1.3): Texte übersetzen, Zahlen im Format der Sprache.
// Nur Re-Exporte. Erzeuger importieren aus dem Kern ausschließlich über src/api/ (scripts/grenze-test.ts, docs/plugins.md#was-im-kern-bleibt).

export { gebiet, komma, tr, trMuster } from "../sprache/sprache.ts";
