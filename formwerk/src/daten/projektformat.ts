// Projektformat-Nummer (Plan §12/§13, 0.96): „neue Version liest alte, alte lehnt neue ab – mit klarer Meldung“.
// Gelesen werden Format 2 und 3 (daten/migration.ts hebt 2 auf 3), geschrieben wird nur PROJEKT_VERSION. Trägt eine
// Datei eine höhere Formatnummer, sagt projektPruefen (schema.ts) das ausdrücklich – mit der Formwerk-Version, die
// sie geschrieben hat – statt „beschädigt“. Scheitert eine Datei im gleichen Format an der Prüfung und stammt sie
// aus einer neueren Formwerk-Version, nennt die Meldung das als wahrscheinlichen Grund.
// Versionen wie electron/updater.cjs (dort für den Updater; scripts/updater-test.ts prüft, dass beide gleich zählen).

const TEIL = /^(0|[1-9]\d{0,5})$/;
export function versionLesen(text: unknown): number[] | null {
  if (typeof text !== "string") return null;
  const teile = text.trim().replace(/^v/i, "").split(".");
  if (teile.length > 4 || !teile.every((t) => TEIL.test(t))) return null;
  return teile.map(Number);
}
// −1, 0, 1; fehlende Teile zählen als 0 (0.95 = 0.95.0). Unlesbar → null
export function versionVergleichen(a: string, b: string): number | null {
  const x = versionLesen(a), y = versionLesen(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

const objekt = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
// „Formwerk 0.96“ aus manifest.app → „0.96“ (nur wenn lesbar)
function appVersion(roh: unknown): string | null {
  if (!objekt(roh) || !objekt(roh.manifest) || typeof roh.manifest.app !== "string") return null;
  const m = /^Formwerk (\S{1,24})$/.exec(roh.manifest.app.trim());
  return m && versionLesen(m[1]) ? m[1] : null;
}
const dieseVersion = (v: string) => (versionLesen(v) ? `Formwerk ${v}` : "diese Formwerk-Version");

// Meldung, wenn die Datei ein neueres Projektformat hat als `lesbar`; sonst null
export function formatZuNeuText(roh: unknown, lesbar: number, app: string): string | null {
  if (!objekt(roh) || !objekt(roh.manifest) || roh.manifest.format !== "formwerk-projekt") return null;
  const v = roh.manifest.version;
  if (typeof v !== "number" || !Number.isInteger(v) || v <= lesbar) return null;
  const von = appVersion(roh);
  return (
    `Dieses Projekt ist zu neu: Projektformat ${v}${von ? ` aus Formwerk ${von}` : ""}, ${dieseVersion(app)} liest Projekte bis Format ${lesbar}. ` +
    `Bitte Formwerk aktualisieren (Hilfe → Nach Updates suchen) – die Datei bleibt unverändert.\n(manifest.version ${v} > ${lesbar})`
  );
}

// Zusatz zur Meldung „beschädigt oder zu neu“, wenn die Datei aus einer neueren Formwerk-Version stammt; sonst null
export function neuereAppText(roh: unknown, app: string): string | null {
  const von = appVersion(roh);
  if (!von || (versionVergleichen(von, app) ?? 0) <= 0) return null;
  return `Die Datei stammt aus Formwerk ${von}, neuer als ${app} – vermutlich nutzt sie etwas, das diese Version noch nicht kennt. Bitte Formwerk aktualisieren.`;
}
