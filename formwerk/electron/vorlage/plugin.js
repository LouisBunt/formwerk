// @ts-check
// __NAME__ – ein Plugin für Formwerk. Speichern lädt es in Formwerk neu, die Vorschau eines laufenden Befehls rechnet
// gleich mit. Fehler stehen mit Zeilennummer in Einstellungen → Plugins → Konsole. Typen und Erklärungen zu `fw` und
// zum Kern: ../formwerk.d.ts (mit „@ts-check“ zeigt ein Editor wie VS Code Tippfehler schon beim Schreiben).
/** @typedef {import("../formwerk").Formwerk} Formwerk */

/** @param {Formwerk} fw */
export default function (fw) {
  fw.erzeuger({
    art: "teil", // nie umbenennen – gespeicherte Projekte finden ihre Objekte über die Art
    version: 1, // bleibt 1: neue Parameter bekommen ihren Startwert, alte nie umbenennen oder entfernen (formwerk.d.ts)
    name: __NAME__,
    parameter: {
      breite: fw.mm(40, { name: "Breite", min: 1, max: 500 }),
      tiefe: fw.mm(30, { name: "Tiefe", min: 1, max: 500 }),
      hoehe: fw.mm(20, { name: "Höhe", min: 1, max: 500 }),
    },
    katalog: { symbol: "◇", suchbegriffe: [], beschreibung: __BESCHREIBUNG__ },
    async bauen(plan, kern) {
      const { breite, tiefe, hoehe } = /** @type {{ breite: number, tiefe: number, hoehe: number }} */ (plan);
      const koerper = await kern.quader({ ecke: [-breite / 2, -tiefe / 2, 0], groesse: [breite, tiefe, hoehe] });
      return { teile: [{ rolle: "teil", name: __NAME__, handle: koerper }] };
    },
  });
}
