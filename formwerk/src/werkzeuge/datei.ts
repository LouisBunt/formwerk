// Datei-Befehle der Oberfläche 2.0: Neu, Öffnen, Speichern, Speichern unter (Projektformat v2, app/projekt.ts)
// und Importieren aller Formate (src/import/: Dateidialog mit Filtern, Ziehen und Ablegen, kurzer Dialog je Datei,
// je Datei ein Verlaufsschritt; früher nur STEP).

import { aktiveAnsicht2 } from "../app/ansicht/bindung2.ts";
import { alsZustand, gespeicherterZustand, neuereVersion, ohneBezugText, projektGeneration, projektLesen, projektMeldung, projektName, projektPfad, projektSchreiben, ueberschreibenFrage, ueberschreibenKlaeren, vonHandOhneBezugMerken } from "../app/projekt.ts";
import { laden, neu, zustand } from "../app/zustand.ts";
import { meldung } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl, direktSetzen } from "../befehle/register.ts";
import { testmodus } from "../diagnose/testschnittstelle.ts";
import { importBefehl, importVorgeben } from "../import/ablauf.ts";
import { referenzbilderEntfernen } from "../import/referenzbild.ts";
import { ablegen, ablegenAnmelden } from "../import/ziehen.ts";
import { importPlattform, plattform, speicherWarnungNehmen } from "../plattform.ts";
import { einstellungen } from "../zustand/einstellungen.ts";
import { exportErstellen, exportMeldung } from "./export.ts";
import { tr } from "../sprache/sprache.ts";

let ablegenAb: (() => void) | null = null;
const NICHTS_GESPEICHERT = tr("Nichts gespeichert – dein Teil ist noch da.");

async function speichern(unter: boolean) {
  // Gespeichert wird das Projekt, das jetzt geladen ist: seine Generation gleich zu Beginn festhalten (app/projekt.ts
  // projektGeneration) – öffnet der Nutzer währenddessen ein anderes (Zuletzt), gehört nichts davon zu diesem
  const generation = projektGeneration();
  const anderesGeladen = () => generation !== projektGeneration();
  // Projekt aus einer neueren Formwerk-Version: vor dem ersten Überschreiben fragen – „Speichern unter …“ lässt die
  // Datei stehen, Abbrechen speichert nicht (app/projekt.ts ueberschreibenKlaeren)
  const wahl = unter ? "unter" : await ueberschreibenKlaeren();
  if (wahl === "abbrechen") {
    // (eine neue Rückfrage löst die alte ab: dann ist sie nicht vom Nutzer abgebrochen und schweigt)
    if (!ueberschreibenFrage.peek()) meldung.value = { text: NICHTS_GESPEICHERT, art: "info" };
    return;
  }
  if (anderesGeladen()) {
    // Die Antwort galt dem vorigen Projekt – nichts schreiben (die Ungespeichert-Nachfrage hält damit einmal an)
    const text = tr("Nicht gespeichert: inzwischen ist ein anderes Projekt geöffnet");
    meldung.value = { text, art: "warnung" };
    vonHandOhneBezugMerken(text);
    return;
  }
  // Genau dieser Stand landet in der Datei – was während Schreiben/Dialog passiert (Strg+Z, Fern …), bleibt ungespeichert.
  // Ziel und Name gehören zu ihm: mit ihm festhalten, vor dem ersten Warten – nie die Bytes von A unter dem Pfad von B
  const z = zustand.peek();
  const name = projektName.peek();
  const ziel = wahl === "unter" ? null : projektPfad.peek();
  const daten = await projektSchreiben(z);
  // Scheitert das Schreiben (voller Datenträger, keine Rechte), wirft das hier mit dem Grund in Worten: der Stand
  // bleibt ungespeichert, die bisherige Datei unversehrt (electron/atomar.cjs)
  const pfad = await plattform.speichern(`${name}.3mf`, daten, ziel);
  if (plattform.istDesktop && !pfad) {
    // Dialog abgebrochen: die Szene bleibt, wie sie ist – ungespeichert, die Nachfrage beim Schließen kommt weiter
    meldung.value = { text: NICHTS_GESPEICHERT, art: "info" };
    return;
  }
  // Maße ohne Bezug stehen nicht in der Datei (projektSchreiben), in der Szene bleiben sie – jedes Mal als Warnung;
  // ebenso eine Sicherungskopie der bisherigen Datei, die sich nicht anlegen ließ (gespeichert ist trotzdem)
  const text = pfad ? tr`Gespeichert: ${pfad}` : tr("Projekt heruntergeladen");
  const warnungen = [ohneBezugText(daten), speicherWarnungNehmen()].filter(Boolean).join(" · ");
  if (anderesGeladen()) {
    // Inzwischen ist ein anderes Projekt geladen: die Datei liegt da, aber Pfad, Name, Hinweis und „gespeichert“
    // gehören zu dem anderen und bleiben, wie sie sind – sonst ersetzte sein nächstes Speichern diese Datei ohne Rückfrage
    const aus = tr`${text} – „${name}“ ist inzwischen nicht mehr geöffnet${warnungen ? ` · ${warnungen}` : ""}`;
    meldung.value = { text: aus, art: "warnung" };
    vonHandOhneBezugMerken(aus);
    return;
  }
  if (pfad) {
    projektPfad.value = pfad;
    projektName.value = pfad.split(/[\\/]/).pop()!.replace(/\.3mf$/i, "");
  }
  gespeicherterZustand.value = z;
  neuereVersion.value = null; // die Datei stammt jetzt von dieser Version
  meldung.value = warnungen ? { text: `${text} · ${warnungen}`, art: "warnung" } : { text, art: "info" };
  vonHandOhneBezugMerken(warnungen ? `${text} · ${warnungen}` : null); // die Ungespeichert-Nachfrage hält damit einmal an (app/projekt.ts)
}

async function oeffnen() {
  const d = await plattform.oeffnen("projekt");
  if (!d) return;
  const szene = await projektLesen(d.daten);
  laden(alsZustand(szene));
  projektPfad.value = d.pfad || null;
  projektName.value = d.name.replace(/\.3mf$/i, "");
  gespeicherterZustand.value = zustand.peek();
  setTimeout(() => aktiveAnsicht2()?.alles(), 300);
  meldung.value = geoeffnet(d.name, szene);
}
// „x.3mf geöffnet – 12 Objekte“, bei einem 0.8-Projekt dazu die Migration („Aus 0.8 übernommen: …“) und bei
// einem Projekt aus einer neueren Formwerk-Version der Hinweis, was beim Speichern verloren ginge – dann als Warnung
function geoeffnet(name: string, szene: Parameters<typeof projektMeldung>[0]): { text: string; art: "info" | "warnung" } {
  const zusatz = projektMeldung(szene);
  return { text: tr`${name} geöffnet – ${szene.objekte.size} Objekte${zusatz ? ` · ${zusatz}` : ""}`, art: neuereVersion.peek() ? "warnung" : "info" };
}

// „Im Slicer öffnen“ (1.0, daten/slicer.ts): wie Exportieren ohne Dialog – die Auswahl, sonst alles Sichtbare mit „Im
// Export“ – als 3MF in Szenenlage (Feinheit normal); der Hauptprozess startet den Slicer aus den Einstellungen (Standard
// OrcaSlicer, sonst der nächste gefundene, zuletzt das Standardprogramm). Die Meldung nennt Pausen/Farbwechsel wie der Export.
async function imSlicer() {
  const e = await exportErstellen("3mf", null, { feinheit: "normal" });
  const wer = await plattform.slicerOeffnen(`${projektName.peek() || "Formwerk"}.3mf`, e.daten, { wahl: einstellungen.peek().slicer.wahl });
  meldung.value = { text: exportMeldung(e, tr`Im Slicer geöffnet: ${wer}`), art: "info" };
}

// ── Import aller Formate (src/import/) ─────────────────────────────────────────────────────────────
// Die frühere Schnittstelle (STEP) bleibt: dateiImportieren, importFern, importName, importNamen, stepKopfPruefen,
// einpassenZeiten – jetzt für STEP, IGES, BREP, STL, OBJ, 3MF, PLY, glTF/GLB, AMF, FBX, SVG, DXF, Bilder und .scad.
export { dateiImportieren, dateienImportieren, type ImportBild, type ImportBericht, type ImportDatei, type ImportErgebnis, type ImportKoerper, importFern } from "../import/ablauf.ts";
export { einpassenZeiten, importName, importNamen, stepKopfPruefen } from "../import/hilfen.ts";

declare global {
  interface Window {
    // Nur im Testmodus (E2E): nächste Import-Datei vorgeben, dann Strg+I – wie Strg+S dort ohne Dialog speichert.
    // o.dialog: der kurze Import-Dialog wie in der Oberfläche (Standard aus: importiert sofort mit den gemerkten Optionen)
    __fwImportVorgeben?: (name: string, daten: string | Uint8Array, o?: { dialog?: boolean; optionen?: Record<string, unknown> }) => void;
    // Nur im Testmodus: Dateien wie beim Ziehen und Ablegen importieren (mit Dialog); pfad wie aus dem Dateimanager
    // (sonst hat eine erzeugte Datei keinen – .fwplugin braucht ihn, e2e/plugin-regal.spec.ts)
    __fwAblegen?: (dateien: { name: string; daten: string | Uint8Array; pfad?: string }[]) => Promise<void>;
    // Nur im Testmodus: ein Projekt (3MF, base64 oder Bytes) öffnen wie Datei → Öffnen – ohne Dialog (E2E)
    __fwProjektOeffnen?: (name: string, daten: string | Uint8Array) => Promise<number>;
  }
}

function base64Bytes(s: string): Uint8Array {
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}

export function dateiAnmelden() {
  ausfuehrungSetzen("datei.speichern", () => speichern(false));
  ausfuehrungSetzen("datei.speichernUnter", () => speichern(true));
  ausfuehrungSetzen("datei.oeffnen", oeffnen);
  if (befehl("datei.imSlicer")) ausfuehrungSetzen("datei.imSlicer", imSlicer);
  // Erst mit dem Katalog-Eintrag – vorher bleibt alles andere startfähig
  if (befehl("datei.importieren")) ausfuehrungSetzen("datei.importieren", importBefehl);
  if (befehl("ansicht.referenzbilderEntfernen")) direktSetzen("ansicht.referenzbilderEntfernen", () => {
    const n = referenzbilderEntfernen();
    meldung.value = { text: n ? tr`${n} Referenzbild${n === 1 ? "" : "er"} entfernt` : tr("Keine Referenzbilder da"), art: "info" };
  });
  // Ziehen und Ablegen aufs Fenster (nicht in Node-Tests)
  if (typeof window !== "undefined" && typeof document !== "undefined" && !ablegenAb) ablegenAb = ablegenAnmelden(window);
  direktSetzen("datei.neu", () => {
    neu();
    referenzbilderEntfernen();
    projektName.value = tr("Neues Projekt");
    projektPfad.value = null;
    gespeicherterZustand.value = zustand.peek();
  });
  if (testmodus()) {
    window.__fwImportVorgeben = (name, daten, o = {}) => {
      importVorgeben([{ name, daten: typeof daten === "string" ? base64Bytes(daten) : daten }], o);
    };
    window.__fwAblegen = (dateien) => {
      const pfade = new Map<File, string>();
      const files = dateien.map((d) => {
        const f = new File([(typeof d.daten === "string" ? base64Bytes(d.daten) : d.daten) as BlobPart], d.name);
        if (d.pfad) pfade.set(f, d.pfad);
        return f;
      });
      return ablegen(files, (f) => pfade.get(f) ?? importPlattform.pfadVon(f));
    };
    window.__fwProjektOeffnen = async (name, daten) => {
      const szene = await projektLesen(typeof daten === "string" ? base64Bytes(daten) : daten);
      laden(alsZustand(szene));
      projektName.value = name.replace(/\.3mf$/i, "");
      gespeicherterZustand.value = zustand.peek();
      meldung.value = geoeffnet(name, szene);
      return szene.objekte.size;
    };
  }
}
