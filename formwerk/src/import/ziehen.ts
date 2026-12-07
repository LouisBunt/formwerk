// Ziehen und Ablegen aufs Fenster: Dateien (auch mehrere) aus dem Dateimanager fallen lassen → Import mit dem
// kurzen Dialog je Datei. Während des Ziehens zeigt ein Hinweis über dem Fenster, dass Loslassen importiert. Ohne diese
// Behandlung öffnete Electron die Datei als Seite im Fenster – darum wird jedes Datei-Ziehen abgefangen.
// Plugin-Pakete (.fwplugin) werden nicht importiert, sondern installiert (Rückfrage im Hauptprozess, plugins/regal.ts).

import { aktiv, meldung } from "../befehle/rahmen.ts";
import { importPlattform } from "../plattform.ts";
import { PAKET_ENDUNG, paketInstallieren } from "../plugins/regal.ts";
import { BEFEHL, dateienImportieren } from "./ablauf.ts";
import type { ImportDatei } from "./lesen.ts";
import { tr } from "../sprache/sprache.ts";

const MAX_DATEIEN = 100;
const MAX_BYTES = 1024 * 1024 * 1024;

const mitDateien = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

function hinweisZeigen(an: boolean) {
  let el = document.getElementById("fw-ablegen");
  if (!an) {
    el?.remove();
    return;
  }
  if (el) return;
  el = document.createElement("div");
  el.id = "fw-ablegen";
  el.className = "fw-ablegen";
  el.textContent = tr("Loslassen zum Importieren – STEP, IGES, BREP, STL, OBJ, 3MF, PLY, glTF, AMF, FBX, SVG, DXF, Bilder, OpenSCAD · Plugins (.fwplugin) werden installiert");
  Object.assign(el.style, {
    position: "fixed",
    inset: "12px",
    zIndex: "10000",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
    padding: "24px",
    border: "2px dashed var(--accent, #6aa9ff)",
    borderRadius: "12px",
    background: "color-mix(in srgb, var(--app, #101418) 72%, transparent)",
    color: "var(--text, #e8eef4)",
    font: "500 16px/1.4 var(--font-ui, system-ui, sans-serif)",
    pointerEvents: "none",
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(el);
}

type PfadVon = (datei: File) => string;
const pfadAusBruecke: PfadVon = (f) => importPlattform.pfadVon(f);

// Abgelegte Dateien lesen (Pfad aus der Desktop-Brücke, sonst "")
export async function abgelegteLesen(dateien: readonly File[], pfadVon: PfadVon = pfadAusBruecke): Promise<(ImportDatei | { name: string; pfad: string; fehler: string })[]> {
  return Promise.all(
    dateien.slice(0, MAX_DATEIEN).map(async (f) => {
      const pfad = pfadVon(f);
      if (f.size > MAX_BYTES) return { name: f.name, pfad, fehler: tr`größer als ${MAX_BYTES / 1024 / 1024} MB` };
      try {
        return { name: f.name, pfad, daten: new Uint8Array(await f.arrayBuffer()) };
      } catch (e) {
        return { name: f.name, pfad, fehler: tr`nicht lesbar (${e instanceof Error ? e.message : e}) – ein Ordner?` };
      }
    }),
  );
}

// pfadVon: woher der Pfad einer Datei kommt (Desktop-Brücke; der Testmodus gibt eigene Pfade vor, src/werkzeuge/datei.ts)
export async function ablegen(alle: readonly File[], pfadVon: PfadVon = pfadAusBruecke): Promise<void> {
  if (!alle.length) return;
  // Auch für Plugin-Pakete: ein neues Plugin ersetzte sonst womöglich das, dessen Befehl gerade läuft
  const a = aktiv.peek();
  if (a) {
    meldung.value = { text: a.id === BEFEHL ? tr("Ein Import läuft noch – danach erneut ablegen") : tr`„${a.name}“ läuft noch – erst beenden (Enter oder Esc), dann ablegen`, art: "fehler" };
    return;
  }
  const pakete = alle.filter((f) => f.name.toLowerCase().endsWith(PAKET_ENDUNG));
  for (const p of pakete) await paketInstallieren(pfadVon(p));
  const dateien = alle.filter((f) => !pakete.includes(f));
  if (!dateien.length) return;
  // Rückfrage und Laden der Pakete dauern: läuft inzwischen ein Befehl, sagen statt still nichts zu importieren
  const b = pakete.length ? aktiv.peek() : null;
  if (b) {
    meldung.value = { text: tr`„${b.name}“ läuft noch – die übrigen Dateien danach erneut ablegen`, art: "fehler" };
    return;
  }
  // Startfenster schließen: der Import gehört in die Szene dahinter
  try {
    const { startfensterOffen } = await import("../app/tastatur.ts");
    startfensterOffen.value = null;
  } catch {
    /* ohne Rahmen (alte Oberfläche) gibt es kein Startfenster */
  }
  const gelesen = await abgelegteLesen(dateien, pfadVon);
  if (dateien.length > MAX_DATEIEN) meldung.value = { text: tr`Nur die ersten ${MAX_DATEIEN} Dateien werden importiert`, art: "info" };
  try {
    await dateienImportieren(gelesen, { quelle: "nutzer", dialog: true });
  } catch {
    /* Meldung zeigt der Befehlsrahmen; Abbruch ist kein Fehler */
  }
}

// Am Fenster anmelden; gibt eine Abmeldung zurück
export function ablegenAnmelden(ziel: Window = window): () => void {
  let tiefe = 0;
  const ueber = (e: DragEvent) => {
    if (!mitDateien(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  };
  const rein = (e: DragEvent) => {
    if (!mitDateien(e)) return;
    tiefe++;
    hinweisZeigen(true);
  };
  const raus = (e: DragEvent) => {
    if (!mitDateien(e)) return;
    tiefe = Math.max(0, tiefe - 1);
    if (tiefe === 0) hinweisZeigen(false);
  };
  const fallen = (e: DragEvent) => {
    if (!mitDateien(e)) return;
    e.preventDefault();
    tiefe = 0;
    hinweisZeigen(false);
    void ablegen([...(e.dataTransfer?.files ?? [])]);
  };
  const ende = () => {
    tiefe = 0;
    hinweisZeigen(false);
  };
  ziel.addEventListener("dragover", ueber);
  ziel.addEventListener("dragenter", rein);
  ziel.addEventListener("dragleave", raus);
  ziel.addEventListener("drop", fallen);
  ziel.addEventListener("dragend", ende);
  return () => {
    ziel.removeEventListener("dragover", ueber);
    ziel.removeEventListener("dragenter", rein);
    ziel.removeEventListener("dragleave", raus);
    ziel.removeEventListener("drop", fallen);
    ziel.removeEventListener("dragend", ende);
    hinweisZeigen(false);
  };
}
