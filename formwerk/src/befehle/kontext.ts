// Kontextleiste (F13 A2): welche Werkzeuge zur Auswahl passen – rein, aus den Daten der Befehle (register.ts `kontext`).
// Ohne laufenden Befehl zeigt die Befehlsleiste (Kopf.tsx) höchstens 9 davon, nach `rang` sortiert, bei einem Körper
// mit Erzeuger zusätzlich „Parameter ändern“ vorn, und immer „⌕ Suche (Leertaste)“. Ein Werkzeug, das noch nicht gebaut
// ist (ohne Ausführung), erscheint nie – nur in der Suche („kommt bald“).
//
//   Auswahl          Lage       Werkzeuge (Rang)
//   nichts           leer       Rechteck, Kreis, Polylinie, Ebene versetzt, Messen
//   1 Körper         koerper    Verschieben, Drehen, Skalieren, Spiegeln, Muster, Bohrung, Schale, Ausschnitt, Boden
//   ≥ 2 Körper       mehrere    Vereinen, Abziehen von ‚Ziel‘, Schneiden, Verschieben, Drehen, Spiegeln, Muster, Boden
//   ebene Fläche     eben       Wand ziehen, Hochziehen, Bohrung, Schale, Ebene versetzt, Text, Magnettaschen
//   runde Fläche     rund       Messen (Push/Pull rund kommt mit 0.9)
//   Kante(n)         kante      Rundung, Fase, Ebene im Winkel, Scharnier
//   Kurve/Region     kurve      Hochziehen, Verschieben, Drehen, Bohrung, Inlay
//   Netzkörper       netz       Verschieben, Drehen, Skalieren, Spiegeln, Bohrung, Netz reparieren, schneiden, Boolean
// Die Reihenfolge folgt einem Rang je Befehl (eine Zahl für alle Lagen) – sie kann darum von der Aufzählung der
// Spezifikation abweichen, wo zwei Zeilen dieselben Werkzeuge verschieden ordnen.

import type { Tag } from "../kern2/protokoll.ts";
import type { Zustand } from "../szene/szene.ts";
import type { Befehl, KontextLage } from "./register.ts";

export const KONTEXT_MAX = 9;
export const PARAMETER_AENDERN = "erzeuger.bearbeiten";

// Art einer gewählten Fläche (aus der Kern-Info): eben, rund – unbekannt, solange die Info fehlt
export type FlaechenArt = (objekt: string, tag: Tag) => "eben" | "rund" | undefined;

export interface AuswahlLage {
  lage: KontextLage;
  erzeuger: boolean; // genau ein Körper mit Erzeuger („Parameter ändern“ vorn)
  koerper: string[]; // gewählte Körper (B-Rep), in Wahlreihenfolge
}

// Welche Lage hat die Auswahl? Teile (Flächen, Kanten) gehen vor Objekten; unter den Objekten Körper vor Netzen vor
// Kurven. Flächen: alle eben → eben, sonst rund (unbekannte zählen als eben, bis die Info da ist).
export function auswahlLage(z: Zustand, flaechenArt: FlaechenArt = () => undefined): AuswahlLage {
  const s = z.szene;
  const w = z.auswahl;
  const koerper = w.objekte.filter((id) => s.objekte.get(id)?.art === "koerper");
  const nur = (lage: KontextLage): AuswahlLage => ({ lage, erzeuger: false, koerper });
  // Skizzen-Elemente (F11 B1) zählen wie Kurven
  const teile = w.teile.filter((t) => s.objekte.has(t.objekt) && t.art !== "element");
  if (!teile.length && w.teile.some((t) => t.art === "element" && s.objekte.has(t.objekt))) return nur("kurve");
  if (teile.length) {
    if (teile.some((t) => t.art === "kante")) return nur("kante");
    return nur(teile.every((t) => flaechenArt(t.objekt, t.tag) !== "rund") ? "eben" : "rund");
  }
  if (koerper.length >= 2) return nur("mehrere");
  if (koerper.length === 1) {
    const o = s.objekte.get(koerper[0]);
    return { lage: "koerper", erzeuger: o?.art === "koerper" && !!o.erzeuger, koerper };
  }
  if (w.objekte.some((id) => s.objekte.get(id)?.art === "netz")) return nur("netz");
  if (w.objekte.some((id) => id.startsWith("region:") || s.objekte.get(id)?.art === "kurve" || s.objekte.get(id)?.art === "skizze")) return nur("kurve");
  return nur("leer");
}

// Lagen eines Befehls: `kontext.wenn`, sonst aus `braucht`
export function lagenVon(b: Befehl): KontextLage[] {
  if (b.kontext?.wenn) return b.kontext.wenn;
  const aus: KontextLage[] = [];
  for (const x of b.braucht ?? []) {
    if (x === "koerper") aus.push("koerper");
    else if (x === "flaeche") aus.push("eben");
    else if (x === "kante") aus.push("kante");
    else aus.push("kurve");
  }
  return aus;
}

const gebaut = (b: Befehl) => !!(b.ausfuehren || b.direkt);

// Alle fertigen Werkzeuge, die zu dieser Lage passen, nach Rang (die Werkstatt hebt sie im Band hervor, F14)
export function passendeWerkzeuge(lage: KontextLage, befehle: readonly Befehl[]): Befehl[] {
  return befehle
    .filter((b) => b.kontext && !b.intern && b.id !== PARAMETER_AENDERN && gebaut(b) && lagenVon(b).includes(lage))
    .sort((a, b) => a.kontext!.rang - b.kontext!.rang || a.name.localeCompare(b.name, "de"));
}

// Werkzeuge der Kontextleiste für eine Lage – höchstens KONTEXT_MAX, nach Rang; „Parameter ändern“ zusätzlich vorn
export function kontextWerkzeuge(l: Pick<AuswahlLage, "lage" | "erzeuger">, befehle: readonly Befehl[]): Befehl[] {
  const liste = passendeWerkzeuge(l.lage, befehle).slice(0, KONTEXT_MAX);
  const p = l.erzeuger ? befehle.find((b) => b.id === PARAMETER_AENDERN && gebaut(b)) : undefined;
  return p ? [p, ...liste] : liste;
}
