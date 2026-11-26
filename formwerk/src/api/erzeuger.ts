// Öffentliche Fläche für Erzeuger-Plugins – Erzeuger-Rahmen: Vertrag, Ablauf, Parameter. Angemeldet wird über api/plugin.ts.
// Nur Re-Exporte. Erzeuger importieren aus dem Kern ausschließlich über src/api/ (scripts/grenze-test.ts, docs/plugins.md#was-im-kern-bleibt).

export { antwortAnwenden, erzeugerAusfuehrung, erzeugerLauf, erzeugerLaufMerken, fragenMitWerten, kopplungAnwenden, nachjustierbar, startParameter } from "../erzeuger/ablauf.ts";
export { merkmalBedienungAbmelden, merkmalBedienungAnmelden } from "../erzeuger/bearbeiten.ts";
export { listeLesen, listenParam } from "../erzeuger/param.ts";
export type { ListenDef } from "../erzeuger/param.ts";
export { bearbeitbar, platzierungPruefen } from "../erzeuger/registry.ts";
export { satzAufloesen, satzFelder } from "../erzeuger/satz.ts";
export type { BauErgebnis, BauOptionen, BeliebigerErzeuger, Bezug, ErzeugerDef, Fragen, Parameter, PlanErgebnis, TeilErgebnis } from "../erzeuger/typen.ts";
export type { SkriptHilfe } from "../fern/protokoll.ts";
