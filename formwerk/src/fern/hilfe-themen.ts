// Hilfe-Themen des MCP (F12 §A6): Reihenfolge und Zweck. Ohne node:-Importe, damit auch die Oberfläche (Hilfe-Fenster,
// Abschnitt „Fernsteuerung“) sie zeigen kann; die Texte liest src/fern/hilfe.ts.

// Reihenfolge der Übersicht; jedes Thema nennt nur Werkzeuge, die es gibt (Test: fern-ausgabe-test)
export const THEMEN = ["arbeitsweise", "kurzschrift", "bezuege", "stapel", "rezepte", "messen", "bilder", "live", "fallen", "kosten"] as const;
export type Thema = (typeof THEMEN)[number];

export const THEMA_ZWECK: Readonly<Record<Thema, string>> = Object.freeze({
  arbeitsweise: "Ablauf eines Auftrags: planen, bauen, prüfen, abgeben",
  kurzschrift: "Antworten auf die Fragen eines Befehls (@x,y,z, Zahlen, Optionen)",
  bezuege: "Objekte über Namen, Flächen und Kanten über Abfragen",
  stapel: "Viele Schritte als einer: Aliase, Prüfungen, Rollback, Probelauf, Verlauf und Warten",
  rezepte: "Parametrische Teile: Rezept anlegen, Werte ändern, aufnehmen, Regal",
  messen: "Ø, Abstand, Mitte–Mitte, Winkel, Wandstärke, Kollision und Überlappung, Kollisionen der ganzen Szene",
  bilder: "Prüfbilder: ortho mit mm/px, Kacheln, Hervorheben, Schnitt, Maße, Lineal, Gelenk",
  live: "Zeiger und Leiste in Louis' Fenster: Auftrag, Pause/Stopp, unsichtbar und übergeben",
  fallen: "Häufige Fehler und wie man sie vermeidet",
  kosten: "Größe der Antworten und sparsames Arbeiten",
});

