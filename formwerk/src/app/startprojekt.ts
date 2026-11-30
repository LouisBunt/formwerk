// Projekt aus der Befehlszeile öffnen (1.0): `formwerk teil.3mf`, Doppelklick im Dateimanager, zweiter Start bei
// laufender App. Den Pfad sucht und prüft der Hauptprozess (electron/startdatei.cjs). Ein Formwerk-Projekt (3MF mit
// Metadata/formwerk.json) wird geöffnet wie „Zuletzt geöffnet“; eine fremde 3MF (Slicer, Netz) kommt wie
// Datei → Importieren in ein neues Projekt – beides mit Nachfrage bei Ungespeichertem. Fehler: Meldung.
// Nur im sichtbaren Fenster (nicht in der unsichtbaren Instanz).
import { effect } from "@preact/signals";
import { Abbruch, meldung } from "../befehle/rahmen.ts";
import { dateiImportieren } from "../import/ablauf.ts";
import { zipOeffnen } from "../import/zip.ts";
import { rahmenPlattform, type Startprojekt } from "../plattform.ts";
import { neuesProjekt } from "./tastatur.ts";
import { zuletztOeffnen } from "./ui/Startfenster.tsx";
import { kernBereit } from "./zustand.ts";
import { tr } from "../sprache/sprache.ts";

const PROJEKT_EINTRAG = "Metadata/formwerk.json";

// Ist das ein Formwerk-Projekt? Steht Metadata/formwerk.json im Inhaltsverzeichnis – entpackt wird dafür nichts (eine
// falsche Größenangabe darin kostet so keinen Speicher; das Öffnen prüft sie). Kein lesbares Zip → nein, dann meldet
// der Import, was mit der Datei nicht stimmt.
export function istFormwerkProjekt(daten: Uint8Array): boolean {
  try {
    return zipOeffnen(daten, tr("Die Datei")).hat(PROJEKT_EINTRAG);
  } catch {
    return false;
  }
}

const kernAbwarten = () =>
  new Promise<void>((fertig) => {
    let aus: (() => void) | null = null;
    aus = effect(() => {
      if (!kernBereit.value) return;
      fertig();
      queueMicrotask(() => aus?.());
    });
  });
const fehlerText = (f: unknown) => (f instanceof Error ? f.message.replace(/^Error invoking remote method '[^']+': (\w+: )?/, "") : String(f));

// Fremde 3MF: wie Datei → Importieren, in ein neues Projekt (Nachfrage bei Ungespeichertem wie beim Öffnen)
async function fremdeImportieren(d: { name: string; pfad: string; daten: Uint8Array }): Promise<boolean> {
  if (!(await neuesProjekt())) return false;
  try {
    const e = await dateiImportieren({ name: d.name, pfad: d.pfad, daten: d.daten }, { quelle: "nutzer" });
    meldung.value = { text: tr`${d.name} importiert (kein Formwerk-Projekt) – ${e.koerper.length || e.objekte?.length || 0} Teil(e)${e.warnungen.length ? ` · ${e.warnungen.join(" · ")}` : ""}`, art: "info" };
    return true;
  } catch (f) {
    if (f instanceof Abbruch) return false;
    meldung.value = { text: tr`${d.name} lässt sich nicht importieren: ${fehlerText(f)}`, art: "fehler" };
    return false;
  }
}

// nacheinander: kommt während des Öffnens noch eins, wartet es
let kette: Promise<unknown> = Promise.resolve();
export function startprojektOeffnen(r: Startprojekt | null | undefined): Promise<unknown> {
  if (!r) return kette;
  kette = kette.then(async () => {
    if (!r.ok) {
      meldung.value = { text: tr`${r.roh} lässt sich nicht öffnen: ${r.text}`, art: "fehler" };
      return;
    }
    await kernAbwarten();
    let d: { name: string; pfad: string; daten: Uint8Array };
    try {
      d = await rahmenPlattform.projektLesenPfad(r.pfad);
    } catch (f) {
      meldung.value = { text: tr`${r.name} lässt sich nicht öffnen: ${fehlerText(f)}`, art: "fehler" };
      return;
    }
    if (istFormwerkProjekt(d.daten)) await zuletztOeffnen({ pfad: r.pfad, name: r.name } as never);
    else await fremdeImportieren(d);
  });
  return kette;
}

let eingehaengt = false;
export function startprojektEinhaengen(): void {
  if (eingehaengt || typeof window === "undefined" || window.formwerkUnsichtbar) return;
  const b = window.formwerk;
  if (!b?.startprojektHolen) return;
  eingehaengt = true;
  b.beiProjektOeffnen?.((r) => void startprojektOeffnen(r));
  void b.startprojektHolen().then(startprojektOeffnen, () => {});
}
