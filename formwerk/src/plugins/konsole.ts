// Die Plugin-Konsole (docs/plugins.md#fehler-und-konsole): je Plugin die letzten Fehler mit Stellen in
// plugin.js – Startfehler, Störungen (Frist, Flut, Absturz des Workers) und Fehler aus plan und bauen. Gespeist zentral
// aus der Zelle (wirt.ts), gezeigt im Regal (Einstellungen → Plugins). Abbrüche und Eingabefehler an einem Feld zählen
// nicht (die stehen am Feld). Texte aus dem Plugin werden nur als Text gezeigt.

import { signal } from "@preact/signals";

export type KonsoleArt = "start" | "stoerung" | "plan" | "bauen" | "worker";
export interface KonsoleEintrag {
  zeit: number;
  art: KonsoleArt;
  text: string;
  stapel?: readonly string[];
}

const MAX = 50; // je Plugin, die ältesten fallen heraus

export const konsole = signal<Readonly<Record<string, readonly KonsoleEintrag[]>>>({});

/** Die Einträge eines Plugins – nur eigene Schlüssel (eine Id wie „constructor“ träfe sonst Object.prototype). */
export const konsoleVon = (id: string): readonly KonsoleEintrag[] => (Object.hasOwn(konsole.value, id) ? konsole.value[id] : []);

export function konsoleSchreiben(id: string, e: Omit<KonsoleEintrag, "zeit">): void {
  const alle = konsole.peek();
  const bisher = Object.hasOwn(alle, id) ? alle[id] : [];
  konsole.value = { ...alle, [id]: [...bisher, { ...e, text: e.text.slice(0, 1000), zeit: Date.now() }].slice(-MAX) };
}

export function konsoleLeeren(id: string): void {
  konsole.value = Object.fromEntries(Object.entries(konsole.peek()).filter(([k]) => k !== id));
}

/** Ein Fehler aus einem Ruf in die Konsole – außer Abbrüchen und Fehlern an einem Feld (Eingabe, nicht Plugin). */
export function konsoleFehler(id: string, art: KonsoleArt, e: unknown): void {
  if (e === null || typeof e !== "object") return void konsoleSchreiben(id, { art, text: String(e) });
  const f = e as { message?: unknown; code?: unknown; feld?: unknown; stapel?: unknown; nutzer?: unknown };
  if (f.code === "abgebrochen" || typeof f.feld === "string" || f.nutzer === true) return;
  const stapel = Array.isArray(f.stapel) ? (f.stapel.filter((x) => typeof x === "string") as string[]) : undefined;
  konsoleSchreiben(id, { art, text: String(f.message ?? e), ...(stapel?.length && { stapel }) });
}
