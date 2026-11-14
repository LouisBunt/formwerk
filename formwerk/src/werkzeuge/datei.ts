// Datei-Befehle der Oberfläche 2.0: Neu, Öffnen, Speichern, Speichern unter (Projektformat v2, app/projekt.ts)
// und Importieren aller Formate (F0-2, src/import/: Dateidialog mit Filtern, Ziehen und Ablegen, kurzer Dialog je Datei,
// je Datei ein Verlaufsschritt; früher nur STEP, G19a).

import { aktiveAnsicht2 } from "../app/ansicht/bindung2.ts";
import { alsZustand, gespeicherterZustand, ohneBezugText, projektLesen, projektMeldung, projektName, projektPfad, projektSchreiben, vonHandOhneBezugMerken } from "../app/projekt.ts";
import { laden, neu, zustand } from "../app/zustand.ts";
import { meldung } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl, direktSetzen } from "../befehle/register.ts";
import { testmodus } from "../diagnose/testschnittstelle.ts";
import { importBefehl, importVorgeben } from "../import/ablauf.ts";
import { referenzbilderEntfernen } from "../import/referenzbild.ts";
import { ablegen, ablegenAnmelden } from "../import/ziehen.ts";
import { plattform } from "../plattform.ts";
import { einstellungen } from "../zustand/einstellungen.ts";
import { exportErstellen, exportMeldung } from "./export.ts";

let ablegenAb: (() => void) | null = null;

async function speichern(unter: boolean) {
  // Genau dieser Stand landet in der Datei – was während Schreiben/Dialog passiert (Strg+Z, Fern …), bleibt ungespeichert
  const z = zustand.peek();
  const daten = await projektSchreiben(z);
  const pfad = await plattform.speichern(`${projektName.peek()}.3mf`, daten, unter ? null : projektPfad.peek());
  if (plattform.istDesktop && !pfad) return; // Dialog abgebrochen
  if (pfad) {
    projektPfad.value = pfad;
    projektName.value = pfad.split(/[\\/]/).pop()!.replace(/\.3mf$/i, "");
  }
  gespeicherterZustand.value = z;
  // Maße ohne Bezug stehen nicht in der Datei (projektSchreiben), in der Szene bleiben sie – jedes Mal als Warnung
  const text = pfad ? `Gespeichert: ${pfad}` : "Projekt heruntergeladen";
  const ohne = ohneBezugText(daten);
  meldung.value = ohne ? { text: `${text} · ${ohne}`, art: "warnung" } : { text, art: "info" };
  vonHandOhneBezugMerken(ohne && `${text} · ${ohne}`); // die Ungespeichert-Nachfrage hält damit einmal an (app/projekt.ts)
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
  meldung.value = { text: geoeffnetText(d.name, szene), art: "info" };
}
// „x.3mf geöffnet – 12 Objekte“, bei einem 0.8-Projekt dazu die Migration („Aus 0.8 übernommen: …“, F13 §1.3)
function geoeffnetText(name: string, szene: Parameters<typeof projektMeldung>[0]): string {
  const migration = projektMeldung(szene);
  return `${name} geöffnet – ${szene.objekte.size} Objekte${migration ? ` · ${migration}` : ""}`;
}

// „Im Slicer öffnen“ (1.0, daten/slicer.ts): wie Exportieren ohne Dialog – die Auswahl, sonst alles Sichtbare mit „Im
// Export“ – als 3MF in Szenenlage (Feinheit normal); der Hauptprozess startet den Slicer aus den Einstellungen (Standard
// OrcaSlicer, sonst der nächste gefundene, zuletzt das Standardprogramm). Die Meldung nennt Pausen/Farbwechsel wie der Export.
async function imSlicer() {
  const e = await exportErstellen("3mf", null, { feinheit: "normal" });
  const wer = await plattform.slicerOeffnen(`${projektName.peek() || "Formwerk"}.3mf`, e.daten, { wahl: einstellungen.peek().slicer.wahl });
  meldung.value = { text: exportMeldung(e, `Im Slicer geöffnet: ${wer}`), art: "info" };
}

// ── Import aller Formate (F0-2, src/import/) ─────────────────────────────────────────────────────────────
// Die Schnittstelle aus W0-6 (STEP) bleibt: dateiImportieren, importFern, importName, importNamen, stepKopfPruefen,
// einpassenZeiten – jetzt für STEP, IGES, BREP, STL, OBJ, 3MF, PLY, glTF/GLB, AMF, FBX, SVG, DXF, Bilder und .scad.
export { dateiImportieren, dateienImportieren, type ImportBild, type ImportBericht, type ImportDatei, type ImportErgebnis, type ImportKoerper, importFern } from "../import/ablauf.ts";
export { einpassenZeiten, importName, importNamen, stepKopfPruefen } from "../import/hilfen.ts";

declare global {
  interface Window {
    // Nur im Testmodus (E2E): nächste Import-Datei vorgeben, dann Strg+I – wie Strg+S dort ohne Dialog speichert.
    // o.dialog: der kurze Import-Dialog wie bei Louis (Standard aus: importiert sofort mit den gemerkten Optionen)
    __fwImportVorgeben?: (name: string, daten: string | Uint8Array, o?: { dialog?: boolean; optionen?: Record<string, unknown> }) => void;
    // Nur im Testmodus: Dateien wie beim Ziehen und Ablegen importieren (mit Dialog)
    __fwAblegen?: (dateien: { name: string; daten: string | Uint8Array }[]) => Promise<void>;
    // Nur im Testmodus: ein Projekt (3MF, base64 oder Bytes) öffnen wie Datei → Öffnen – ohne Dialog (F11 A2 E2E)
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
  // Erst mit dem Katalog-Eintrag (Integrator W0-6) – vorher bleibt alles andere startfähig
  if (befehl("datei.importieren")) ausfuehrungSetzen("datei.importieren", importBefehl);
  if (befehl("ansicht.referenzbilderEntfernen")) direktSetzen("ansicht.referenzbilderEntfernen", () => {
    const n = referenzbilderEntfernen();
    meldung.value = { text: n ? `${n} Referenzbild${n === 1 ? "" : "er"} entfernt` : "Keine Referenzbilder da", art: "info" };
  });
  // Ziehen und Ablegen aufs Fenster (nicht in Node-Tests)
  if (typeof window !== "undefined" && typeof document !== "undefined" && !ablegenAb) ablegenAb = ablegenAnmelden(window);
  direktSetzen("datei.neu", () => {
    neu();
    referenzbilderEntfernen();
    projektName.value = "Neues Projekt";
    projektPfad.value = null;
    gespeicherterZustand.value = zustand.peek();
  });
  if (testmodus()) {
    window.__fwImportVorgeben = (name, daten, o = {}) => {
      importVorgeben([{ name, daten: typeof daten === "string" ? base64Bytes(daten) : daten }], o);
    };
    window.__fwAblegen = (dateien) => ablegen(dateien.map((d) => new File([(typeof d.daten === "string" ? base64Bytes(d.daten) : d.daten) as BlobPart], d.name)));
    window.__fwProjektOeffnen = async (name, daten) => {
      const szene = await projektLesen(typeof daten === "string" ? base64Bytes(daten) : daten);
      laden(alsZustand(szene));
      projektName.value = name.replace(/\.3mf$/i, "");
      gespeicherterZustand.value = zustand.peek();
      meldung.value = { text: geoeffnetText(name, szene), art: "info" };
      return szene.objekte.size;
    };
  }
}
