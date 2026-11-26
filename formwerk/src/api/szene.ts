// Öffentliche Fläche für Erzeuger-Plugins – Szene und Merkmale (Übergang: fällt mit einer späteren Interaktions-API).
// Nur Re-Exporte. Erzeuger importieren aus dem Kern ausschließlich über src/api/ (scripts/grenze-test.ts, docs/plugins.md#was-im-kern-bleibt).

export { mitObjekt, neueId, ohneObjekte } from "../szene/szene.ts";
export type { SzObjekt, Szene } from "../szene/szene.ts";
export { alsBearbeitet, ankerAus, farbenNachfuehren, flach, geometrieErsetzen, masseNachfuehren, merkmalArt, merkmalArtAbmelden, merkmalArtAnmelden, merkmaleSperre, rahmenGueltig, tagsNachfuehren } from "../werkzeuge/merkmale.ts";
export type { MerkmalArt } from "../werkzeuge/merkmale.ts";
