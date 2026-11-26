// Hinweis des Hauptprozesses beim Start aus dem Quellbaum: der native Kern passt nicht zu den Quellen. Im gepackten
// Programm kommt nie einer. berechnung.ts setzt ihn aus der Zustandsnachricht des Kern-Hosts, Hilfe → Über zeigt ihn.
import { signal } from "@preact/signals";

export const kernHinweis = signal<string | null>(null);
