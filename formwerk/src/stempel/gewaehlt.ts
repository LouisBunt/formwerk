// Selbst gewählte Dateien des Stempels: Pfade von Bildern und SVG-Dateien, die der Nutzer in einem eigenen Lauf gelesen
// hat (getippt, über „Wählen …“, sein Teil im Panel). Nur solche liest der Stempel auch in Rezepten und per
// Fernsteuerung (befehl.ts). Formwerk merkt sie sich auf diesem Rechner im Speicher der App – localStorage, der wie die
// Einstellungen im Nutzerordner liegt – über Sitzungen hinweg, nie im Projekt: ein fremdes Projekt oder Rezept gibt so
// keinen Pfad frei. Gemerkt wird der Pfad Zeichen für Zeichen, wie er im Feld steht. Höchstens GEWAEHLT_HOECHSTENS Pfade;
// der am längsten nicht gelesene fällt zuerst weg. Ohne Speicher (gesperrt, voll, Node ohne localStorage) gilt das
// Gemerkte nur für diese Sitzung.

const SCHLUESSEL = "formwerk.stempel.dateien";
export const GEWAEHLT_HOECHSTENS = 100;
const PFAD_MAX = 4096;

const gueltig = (p: unknown): p is string => typeof p === "string" && p.length > 0 && p.length <= PFAD_MAX && !/[\u0000-\u001f\u007f]/.test(p);

let sitzung: string[] = []; // in dieser Sitzung gelesen – gilt auch, wenn der Speicher fehlt oder nichts annimmt

function speicher(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // Zugriff verweigert (Browser mit gesperrtem Speicher)
  }
}

function gespeichert(s: Storage | null): string[] {
  if (!s) return [];
  try {
    const roh: unknown = JSON.parse(s.getItem(SCHLUESSEL) ?? "[]");
    return Array.isArray(roh) ? roh.filter(gueltig).slice(-GEWAEHLT_HOECHSTENS) : [];
  } catch {
    return []; // kaputter Eintrag: zählt wie keiner, das nächste Merken schreibt ihn neu
  }
}

const hinten = (liste: readonly string[], pfad: string) => [...liste.filter((p) => p !== pfad), pfad].slice(-GEWAEHLT_HOECHSTENS);

/** Hat der Nutzer diesen Pfad selbst gewählt (in dieser oder einer früheren Sitzung)? */
export const selbstGewaehlt = (pfad: string): boolean => gueltig(pfad) && (sitzung.includes(pfad) || gespeichert(speicher()).includes(pfad));

/** Gelesen in einem Lauf, der lesen durfte: merken bzw. als zuletzt gelesen nach hinten rücken. */
export function gewaehltMerken(pfad: string): void {
  if (!gueltig(pfad)) return;
  sitzung = hinten(sitzung, pfad);
  const s = speicher();
  if (!s) return;
  try {
    s.setItem(SCHLUESSEL, JSON.stringify(hinten(gespeichert(s), pfad)));
  } catch {
    /* voll oder gesperrt: gemerkt nur für diese Sitzung */
  }
}
