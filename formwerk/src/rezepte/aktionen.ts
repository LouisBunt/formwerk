// Was der Nutzer im Rezept-Regal der Oberfläche anklickt: ein weiteres Teil aus einem Rezept, ein Rezept ins Regal
// legen, eins aus dem Regal ins Projekt holen. Dieselben Wege wie die Fernsteuerung (methoden-rezept.ts), nur im Namen des
// Nutzers (Verlauf „nutzer“) und mit Meldung statt Fehlerantwort. Dazu die Signale, die das Regal anzeigt.

import { signal } from "@preact/signals";
import { aktiv, meldung, starten } from "../befehle/rahmen.ts";
import { alsFernFehler, nutzerKontext, regalHolen, rezeptAnlegenFern, type RegalEintrag } from "../fern/methoden-rezept.ts";
import { fehlerBild } from "../fern/verteiler.ts";
import { zustand } from "../app/zustand.ts";
import { rezepteVon } from "./zugriff.ts";
import { tr } from "../sprache/sprache.ts";

// Das Regal im Nutzerordner: null = noch nicht gelesen, [] = leer; undefined als Regal = es gibt keins (reiner Browser)
export const regalListe = signal<RegalEintrag[] | null>(null);
export const regalDa = (): boolean => regalHolen() !== undefined;
export const regalFehler = signal<string | null>(null);
export const regalBeschaeftigt = signal(false);
// Das Regal hat schon ein Rezept dieses Namens: die Zeile fragt „Ersetzen?“ (nie stillschweigend überschreiben)
export const regalErsetzenFrage = signal<string | null>(null);

export async function regalLaden(): Promise<void> {
  const r = regalHolen();
  if (!r) {
    regalListe.value = [];
    return;
  }
  try {
    regalListe.value = await r.liste();
    regalFehler.value = null;
  } catch (e) {
    regalFehler.value = fehlerBild(alsFernFehler(e)).text;
  }
}

function frei(was: string): boolean {
  if (aktiv.peek()) {
    meldung.value = { text: tr`${was}: erst den laufenden Befehl beenden (Enter oder Esc)`, art: "info" };
    return false;
  }
  return true;
}

async function mitMeldung(was: string, f: () => Promise<string>): Promise<void> {
  if (!frei(was) || regalBeschaeftigt.peek()) return;
  regalBeschaeftigt.value = true;
  try {
    meldung.value = { text: await f(), art: "info" };
  } catch (e) {
    meldung.value = { text: `${was}: ${fehlerBild(alsFernFehler(e)).text}`, art: "fehler" };
  } finally {
    regalBeschaeftigt.value = false;
  }
}

// Ein weiteres Teil aus einem Rezept des Projekts (aus: Id) oder aus dem Regal (aus: „regal:<id>“)
export function rezeptTeilNeu(aus: string): Promise<void> {
  return mitMeldung(tr("Neues Teil"), async () => {
    const r = await rezeptAnlegenFern({ aus }, nutzerKontext(), regalHolen(), true);
    const name = (r.rezept as { name: string }).name;
    if (aus.startsWith("regal:")) void regalLaden();
    return tr`Rezept ‚${name}‘: neues Teil`;
  });
}

// Ein Projekt-Rezept ins Regal (ein gleichnamiges wird nur mit ueberschreiben ersetzt – dann fragt die Oberfläche)
export function rezeptInsRegal(id: string, ueberschreiben = false): Promise<void> {
  return mitMeldung(tr("Ins Regal legen"), async () => {
    const regal = regalHolen();
    if (!regal) throw new Error(tr("Das Rezept-Regal gibt es nur in der Desktop-App"));
    const rezept = rezepteVon(zustand.peek().szene).find((r) => r.id === id);
    if (!rezept) throw new Error(tr("Rezept nicht gefunden"));
    try {
      await regal.schreiben(rezept, ueberschreiben);
    } catch (e) {
      if (fehlerBild(alsFernFehler(e)).kuerzel === "datei_existiert") {
        regalErsetzenFrage.value = id;
        return tr`Im Regal gibt es ‚${rezept.name}‘ schon – „Ersetzen?“ in der Zeile bestätigt`;
      }
      throw e;
    }
    regalErsetzenFrage.value = null;
    await regalLaden();
    return tr`Rezept ‚${rezept.name}‘ liegt im Regal`;
  });
}

// Werte ändern: das Panel des Rezept-Teils (Umschalt+E) – das erste Teil des Rezepts wird gewählt
export function rezeptWerteAendern(teilId: string): void {
  if (!frei(tr("Werte ändern"))) return;
  const z = zustand.peek();
  if (!z.szene.objekte.has(teilId)) return;
  void starten("erzeuger.bearbeiten", { quelle: "nutzer", parameter: { id: teilId } });
}

// Vom Rezept-Teil (Eigenschaften, Szenenbaum) aus: das Rezept dieses Teils ins Regal
export function rezeptTeilInsRegal(teilId: string): Promise<void> {
  const o = zustand.peek().szene.objekte.get(teilId);
  const id = o?.art === "koerper" && o.erzeuger?.art === "rezept" && typeof o.erzeuger.parameter.rezept === "string" ? o.erzeuger.parameter.rezept : undefined;
  return id ? rezeptInsRegal(id) : Promise.resolve();
}
