// Welche Fassung eines sichtbaren Texts gilt. Entscheidung zur Alltagssprache: Fachwörter werden nur auf dem
// Anfängerweg und in „Geführt“ ersetzt – Werkstatt, Werkbank und Klassisch behalten ihren Wortlaut, erfahrene Nutzer
// hängen daran. Muster in einem Modul: die Texte der Werkstatt stehen gesammelt in einer Konstante WERKSTATT_TEXTE, die
// der Wächter für die Alltagssprache (scripts/alltagssprache-test.ts) nicht liest; der Text für „Geführt“ steht an
// seinem Ort, und der Wächter prüft ihn:
//   const WERKSTATT_TEXTE = { waehlen: "Einen Netzkörper wählen" } as const;
//   throw fehler(inGefuehrt() ? "Ein STL-Teil wählen" : WERKSTATT_TEXTE.waehlen);
//
// Das Modul hängt an nichts, damit es auch im Netz-Worker läuft. Woher es die Anordnung kennt, setzt die Umgebung: im
// Fenster die Einstellungen (zustand/einstellungen.ts), im Netz-Worker die Anfrage (netz/dienst.ts schickt die
// Anordnung mit, netz/worker.ts setzt sie). Ohne Quelle – Skripte und Tests ohne Einstellungen – gilt die Werkstatt.

let quelle: () => boolean = () => false;

// Ist die Anordnung „Geführt“ gewählt? Dann gilt der Text in Alltagssprache.
export const inGefuehrt = (): boolean => quelle();

export function gefuehrtQuelle(f: () => boolean): void {
  quelle = f;
}
