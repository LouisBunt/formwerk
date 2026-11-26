// Öffentliche Fläche für Erzeuger-Plugins – Vektor- und Matrixrechnung.
// Nur Re-Exporte. Erzeuger importieren aus dem Kern ausschließlich über src/api/ (scripts/grenze-test.ts, docs/plugins.md#was-im-kern-bleibt).

export { EINS, anwenden, aufEbene, aufEbeneProjizieren, ausEbene, drehung, ebenenY, einheit, invers, kreuz, laenge, mal, matMal, minus, plus, punkt, richtungAnwenden, verschiebung } from "../werkzeuge/mathe.ts";
