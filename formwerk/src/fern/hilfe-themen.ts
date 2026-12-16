// Hilfe-Themen des MCP: Reihenfolge und Zweck. Ohne node:-Importe, damit auch die Oberfläche (Hilfe-Fenster,
// Abschnitt „Fernsteuerung“) sie zeigen kann; die Texte liest src/fern/hilfe.ts.

// Reihenfolge der Übersicht; jedes Thema nennt nur Werkzeuge, die es gibt (Test: fern-ausgabe-test)
export const THEMEN = ["arbeitsweise", "kurzschrift", "bezuege", "stapel", "rezepte", "messen", "bilder", "live", "fallen", "kosten", "vollcad", "freiform"] as const;
export type Thema = (typeof THEMEN)[number];

export const THEMA_ZWECK: Readonly<Record<Thema, string>> = Object.freeze({
  arbeitsweise: "Auftragsablauf: planen, bauen, prüfen, abgeben",
  kurzschrift: "Antworten an Befehle (@x,y,z, Zahlen, Optionen)",
  bezuege: "Objekte über Namen, Flächen/Kanten über Abfragen",
  stapel: "Viele Schritte als einer: Aliase, Prüfungen, Rollback, Probelauf",
  rezepte: "Parametrische Teile: anlegen, ändern, aufnehmen, Regal",
  messen: "Ø, Abstand, Winkel, Wandstärke und Kollisionen",
  bilder: "Prüfbilder: ortho, Kacheln, Hervorheben, Schnitt, Maße",
  live: "Zeiger/Leiste im Fenster: Auftrag, Pause/Stopp, übergeben",
  fallen: "Häufige Fehler und wie man sie vermeidet",
  kosten: "Antwortgröße und sparsames Arbeiten",
  vollcad: "Parameter (fx), Werkstoffe, Baugruppen, Normteile, 2D-PDF & BOM",
  freiform: "SubD-Käfig, Crease-Grate, 6 Pinsel, Remesh & Manifold-Boolesch",
});

