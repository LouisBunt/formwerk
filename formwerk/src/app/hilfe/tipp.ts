// Tooltips (1.0) ohne Oberfläche: was ein Knopf zeigt und wo der Tooltip steht. Die Komponente
// (app/ui/Tooltip.tsx) liest die Angaben am Element – `data-befehl` (Befehlskatalog: Name, Kurzbeschreibung, Taste aus der
// wirksamen Belegung), `data-tip` (eigener Text) oder ein altes `title` – und fragt hier nach dem Inhalt. So steht jeder
// Werkzeug-Knopf mit denselben Angaben da wie in Suche und Hilfe, und der Test (scripts/hilfe-test.tsx) prüft dieselbe
// Regel, die die Oberfläche benutzt.

import type { Befehl } from "../../befehle/register.ts";

export const TIPP_VERZOEGERUNG = 400; // ms Ruhe über einem Knopf, bis der Tooltip kommt
export const TIPP_ABSTAND = 8; // px zwischen Knopf und Tooltip
export const TIPP_RAND = 8; // px Mindestabstand zum Fensterrand

export interface TippQuelle {
  befehl?: string | null; // data-befehl
  tip?: string | null; // data-tip
  titel?: string | null; // title (bzw. das beim Überfahren weggenommene data-tip-titel)
  name?: string | null; // data-tip-name: fetter Name, dann ist data-tip die Beschreibung
  taste?: string | null; // data-tip-taste
}

export interface TippInhalt {
  name?: string; // fett, erste Zeile
  taste?: string; // Tastenkürzel rechts neben dem Namen
  text?: string; // Kurzbeschreibung
  extra?: string; // Zusatz des Knopfs: Sperrgrund, Rückgängig-Schritt …
  bald?: true; // Befehl noch nicht gebaut
}

// Tasten, die am Ende eines Titels in Klammern stehen dürfen: „Alles zeigen (Pos1)“, „Nicht gespeichert (Strg+S)“,
// „Körper wählen (1)“, „Hochziehen (⇧+E)“ – aber nicht „Exportieren (STL, 3MF, STEP …)“
const TASTE = /^(?:(?:Strg|Umschalt|Alt|⇧|Ctrl|Shift)\+)*(?:F\d{1,2}|Pos1|Ende|Entf|Leertaste|Esc|Escape|Enter|Tab|Rücktaste|Home|End|Del|Space|Backspace|[A-Za-zÄÖÜäöü0-9,.]|⇧[A-Za-z0-9])$/;

export function titelTeilen(t: string): { name: string; taste?: string } {
  const m = /^(.*\S)\s+\(([^()]{1,24})\)$/.exec(t);
  return m && TASTE.test(m[2]) ? { name: m[1], taste: m[2] } : { name: t };
}

// Inhalt eines Tooltips. `finden` liefert den Katalog-Eintrag, `taste` das Kürzel in Anzeigeform (leer = keins).
// Ein Katalog-Befehl zeigt Name · Taste · Beschreibung; ein eigener Text am Knopf, der mehr sagt (Sperrgrund, „Nicht
// wählbar: …“), steht darunter. Ohne Befehl: der eigene Text, eine Taste in Klammern am Ende wird zum Kürzel.
export function tippInhalt(q: TippQuelle, finden: (id: string) => Befehl | undefined, taste: (id: string) => string): TippInhalt | null {
  const eigen = (q.tip ?? q.titel ?? "").trim();
  const b = q.befehl ? finden(q.befehl) : undefined;
  if (b && !b.intern) {
    const t = taste(b.id);
    const kopie = eigen === b.beschreibung || eigen === b.name || eigen.startsWith(`${b.name} (`) || eigen.startsWith(`${b.name} –`);
    const aus: TippInhalt = { name: b.name, text: b.beschreibung };
    if (t) aus.taste = t;
    if (eigen && !kopie) aus.extra = eigen;
    if (!(b.ausfuehren || b.direkt)) aus.bald = true;
    return aus;
  }
  if (q.name?.trim()) {
    const aus: TippInhalt = { name: q.name.trim() };
    if (q.taste?.trim()) aus.taste = q.taste.trim();
    if (eigen) aus.text = eigen;
    return aus;
  }
  if (!eigen) return null;
  const { name, taste: k } = titelTeilen(eigen);
  // Mehrzeilig oder lang: alles als Text; kurz: als Name (fett), mit Taste rechts
  if (name.includes("\n") || name.length > 60) return k ? { text: name, taste: k } : { text: name };
  return k ? { name, taste: k } : { name };
}

export interface Rechteck {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// Lage des Tooltips: unter dem Knopf, mittig; passt er unten nicht hin, darüber; nie aus dem Fenster (links/rechts und
// oben/unten auf TIPP_RAND begrenzt). Größe = gemessene Größe des Tooltips.
export function tippLage(ziel: Rechteck, groesse: { breite: number; hoehe: number }, fenster: { breite: number; hoehe: number }): { x: number; y: number; oben: boolean } {
  const mitte = (ziel.left + ziel.right) / 2;
  const maxX = Math.max(TIPP_RAND, fenster.breite - groesse.breite - TIPP_RAND);
  const x = Math.min(maxX, Math.max(TIPP_RAND, mitte - groesse.breite / 2));
  const unten = ziel.bottom + TIPP_ABSTAND;
  const oben = ziel.top - TIPP_ABSTAND - groesse.hoehe;
  const passtUnten = unten + groesse.hoehe <= fenster.hoehe - TIPP_RAND;
  const nachOben = !passtUnten && oben >= TIPP_RAND;
  const maxY = Math.max(TIPP_RAND, fenster.hoehe - groesse.hoehe - TIPP_RAND);
  const y = Math.min(maxY, Math.max(TIPP_RAND, nachOben ? oben : unten));
  return { x: Math.round(x), y: Math.round(y), oben: nachOben };
}
