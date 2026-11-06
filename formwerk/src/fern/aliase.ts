// Umbenannte und entfallene Befehls-Ids (F12 §A3) und die Suche nach dem nächsten Treffer bei Tippfehlern – rein,
// ohne Oberfläche: die Fern-Befehle (methoden-befehl.ts) antworten damit auf befehl_unbekannt, MCP und CLI zeigen
// dieselben Texte. Eine Id, die es in dieser App noch gibt, gilt immer zuerst – so bleibt die Tabelle richtig, bevor
// und nachdem F13 die Befehle umbenennt bzw. entfernt (Alias für eine Version).
//
// Editierdistanz und Schwelle nach SolidCraft (crates/engine/src/schema/check.rs `nearest`, MIT OR Apache-2.0 –
// NOTICE): kurze Schlüssel dürfen höchstens eine Änderung entfernt sein, längere ⌊Länge/3⌋.

// Alte Id → neue Id (F13 §1.5 Nr. 4)
export const ALIASE: Readonly<Record<string, string>> = Object.freeze({
  "druck.passprobe": "bearbeiten.ausschnitt",
  "druck.passprobenEntfernen": "bearbeiten.ausschnitteEntfernen",
});

// Befehle, die es druckerfrei nicht mehr gibt (F13 D3) – mit dem, was stattdessen gilt
const SLICER = "entfällt – Formwerk ist druckerfrei, das macht jetzt der Slicer";
export const ENTFALLEN: Readonly<Record<string, string>> = Object.freeze({
  "druck.check": `${SLICER}; dicht/gültig zeigt formwerk_objekt_info`,
  "druck.brimOhren": SLICER,
  "druck.gehaeuseProbe": "entfällt – Formwerk ist druckerfrei (Spiele sind normale Parameter mit festen Startwerten)",
  "druck.gehaeuseEinmessen": "entfällt – Formwerk ist druckerfrei (Spiele sind normale Parameter)",
  "druck.wellenprobe": "entfällt – Formwerk ist druckerfrei (Spiele sind normale Parameter)",
  "druck.wellenprobeEinmessen": "entfällt – Formwerk ist druckerfrei (Spiele sind normale Parameter)",
  "druck.scharnierProbe": "entfällt – Formwerk ist druckerfrei (der Spalt ist ein Parameter des Scharniers)",
  "druck.scharnierEinmessen": "entfällt – Formwerk ist druckerfrei (der Spalt ist ein Parameter des Scharniers)",
  "druck.inlaySpielreihe": "entfällt – Formwerk ist druckerfrei (das Spiel ist ein Parameter des Inlays)",
  "datei.inlaysExportieren": "entfällt – Inlays exportiert formwerk_export mit ids",
  "ansicht.druckMarkierung": SLICER,
});

// Levenshtein-Distanz (Einfügen, Löschen, Ersetzen je 1)
export function editierDistanz(a: string, b: string): number {
  if (a === b) return 0;
  const x = [...a];
  const y = [...b];
  let vorher = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const jetzt = [i];
    for (let j = 1; j <= y.length; j++) jetzt[j] = Math.min(vorher[j]! + 1, jetzt[j - 1]! + 1, vorher[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    vorher = jetzt;
  }
  return vorher[y.length]!;
}

const SCHLUESSEL_MAX = 64;

// Der nächste erlaubte Schlüssel, wenn er nah genug für einen Tippfehler ist (sonst undefined)
export function naechster(schluessel: string, erlaubt: Iterable<string>): string | undefined {
  if (schluessel.length > SCHLUESSEL_MAX) return undefined;
  const k = schluessel.toLowerCase();
  const nah = Math.max(1, Math.floor([...k].length / 3));
  let best: { d: number; s: string } | undefined;
  for (const s of erlaubt) {
    const d = editierDistanz(k, s.toLowerCase());
    if (d <= nah && (!best || d < best.d)) best = { d, s };
  }
  return best?.s;
}

const woerter = (t: string) =>
  t
    .toLowerCase()
    .split(/[^a-z0-9äöüß]+/)
    .filter((w) => w.length >= 3);

// Die drei nächsten Befehls-Ids zu einer unbekannten: Distanz über Id und Suchbegriffe, ein gemeinsames Wort zählt
// wie eine Änderung weniger. Nur Kandidaten, die nah genug sind oder ein Wort teilen.
export function aehnlicheIds(id: string, befehle: readonly { id: string; suchbegriffe?: readonly string[]; name?: string }[], anzahl = 3): string[] {
  const roh = id.trim().toLowerCase();
  const letztes = roh.split(".").pop() ?? roh;
  const gesucht = new Set(woerter(roh));
  const bewertet: { id: string; d: number }[] = [];
  for (const b of befehle) {
    const kandidaten = [b.id, b.id.split(".").pop() ?? b.id, ...(b.suchbegriffe ?? []), ...(b.name ? [b.name] : [])].map((t) => t.toLowerCase());
    let d = Math.min(...kandidaten.map((k) => Math.min(editierDistanz(roh, k), editierDistanz(letztes, k))));
    const gemeinsam = [b.id, ...(b.suchbegriffe ?? [])].some((t) => woerter(t).some((w) => gesucht.has(w)));
    if (gemeinsam) d -= 1;
    const grenze = Math.max(1, Math.floor([...letztes].length / 3));
    if (d <= grenze || gemeinsam) bewertet.push({ id: b.id, d });
  }
  return bewertet
    .sort((a, b) => a.d - b.d || a.id.localeCompare(b.id))
    .slice(0, anzahl)
    .map((x) => x.id);
}

// Steckt eine Antwort in der Id? („koerper.quader 60 40“, „bearbeiten.rundung 2“)
export const antwortenInId = (id: string): boolean => /\s/.test(id.trim()) || /\s\d|\d\s|@/.test(id);

export type IdAufloesung = { ok: true; id: string; warnung?: string } | { ok: false; heisstJetzt?: string; entfaellt?: string };

// Was mit einer Befehls-Id geschieht: vorhanden → sie selbst; umbenannt und das Ziel da → das Ziel samt Warnung;
// entfallen → Grund; sonst nichts (der Aufrufer sucht ähnliche)
export function idAufloesen(id: string, vorhanden: (id: string) => boolean): IdAufloesung {
  if (vorhanden(id)) return { ok: true, id };
  const neu = ALIASE[id];
  if (neu && vorhanden(neu)) return { ok: true, id: neu, warnung: `„${id}“ heißt jetzt „${neu}“` };
  if (neu) return { ok: false, heisstJetzt: neu };
  const grund = ENTFALLEN[id];
  return grund ? { ok: false, entfaellt: grund } : { ok: false };
}
