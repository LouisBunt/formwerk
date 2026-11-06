// Hilfe-Themen des MCP (F12 §A6) aus src/fern/hilfe/*.md – im Bündel (vite.fern.config.ts) eingebaut über
// import.meta.glob, im Repo (Node, strip-only) von der Platte gelesen. Vorbild SolidCraft `skill_reference`.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Themen und Zweck stehen ohne node:-Importe in hilfe-themen.ts (die Hilfe der Oberfläche listet sie auch)
import { THEMA_ZWECK, THEMEN, type Thema } from "./hilfe-themen.ts";
export { THEMA_ZWECK, THEMEN, type Thema };

let texte: Record<string, string> | null = null;

function laden(): Record<string, string> {
  if (texte) return texte;
  let roh: Record<string, string> | null = null;
  try {
    // Vite ersetzt den Aufruf beim Bündeln durch die Texte; in Node gibt es import.meta.glob nicht (→ Platte)
    roh = import.meta.glob("./hilfe/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  } catch {
    roh = null;
  }
  const aus: Record<string, string> = {};
  if (roh) {
    for (const [datei, text] of Object.entries(roh)) aus[path.basename(datei, ".md")] = text;
  } else {
    const ordner = path.join(path.dirname(fileURLToPath(import.meta.url)), "hilfe");
    for (const t of THEMEN) {
      try {
        aus[t] = fs.readFileSync(path.join(ordner, `${t}.md`), "utf8");
      } catch {
        // fehlt im Paket: das Thema fehlt dann in der Übersicht
      }
    }
  }
  texte = aus;
  return aus;
}

export const istThema = (t: unknown): t is Thema => typeof t === "string" && (THEMEN as readonly string[]).includes(t);

export function hilfeText(thema: Thema): string | null {
  return laden()[thema] ?? null;
}

// Übersicht ohne Thema: je Thema eine Zeile
export function hilfeUebersicht(): { themen: Thema[]; text: string } {
  const da = THEMEN.filter((t) => laden()[t] !== undefined);
  return { themen: da, text: da.map((t) => `${t}: ${THEMA_ZWECK[t]}`).join("\n") };
}
