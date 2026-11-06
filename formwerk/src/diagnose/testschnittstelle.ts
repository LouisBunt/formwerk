// Test-Schnittstelle `window.__fw` für die Playwright-E2E-Tests (e2e/). Nur im Testmodus: Electron startet
// mit FORMWERK_TEST=1, das Preload meldet das als `window.formwerkTest`. In der normalen App gibt es sie nicht.
//
// Die Oberfläche meldet ihre Teile an (szene, untaetig, welt2bild) – so überlebt die Schnittstelle den
// Umbau der Oberfläche in Abschnitt A, die Tests sprechen immer dieselben Funktionen an.

import type { KernV2 } from "../kern2/protokoll.ts";
import { leistung, type Leistungsdaten } from "./leistung.ts";

export type Punkt3 = [number, number, number];

export interface TestAnbieter {
  szene(): unknown; // JSON-taugliche Momentaufnahme: Objekte, Volumen, Anzahlen, IDs
  kernBeschaeftigt(): boolean;
  welt2bild(p: Punkt3): { x: number; y: number } | null; // Fensterkoordinaten (clientX/Y) oder null hinter der Kamera
  kamera?(): { position: Punkt3; ziel: Punkt3; fov: number; ortho: boolean } | null; // F13 A1
  anordnungSetzen?(id: string): void; // F14: Anordnung wählen (Werkstatt, Werkbank, Geführt, Klassisch)
  schnittSetzen?(z: number | null): void; // F14 B5: Schnittregler auf Höhe z (mm) bzw. aus
  bildPunkt?(x: number, y: number, breite: number, hoehe: number): Promise<[number, number, number] | null>; // Fern-Bild der aktuellen Ansicht: Farbe eines Bildpunkts
}

export interface TestSchnittstelle {
  version: 1;
  kern?: KernV2;
  szene(): unknown;
  untaetig(zeitlimitMs?: number): Promise<void>;
  welt2bild(p: Punkt3): { x: number; y: number } | null;
  kamera(): { position: Punkt3; ziel: Punkt3; fov: number; ortho: boolean } | null; // F13 A1: Projektion der Ansicht
  leistung(): Leistungsdaten;
  anordnungSetzen(id: string): void; // F14
  schnittSetzen(z: number | null): void; // F14 B5
  bildPunkt(x: number, y: number, breite?: number, hoehe?: number): Promise<[number, number, number] | null>; // F14 B5: Bild wie für Vorschaubild und MCP (nie mit Schnitt)
  fehler: string[]; // gesammelte unbehandelte Fehler der Seite
}

declare global {
  interface Window {
    formwerkTest?: boolean;
    formwerkUnsichtbar?: boolean; // eigene unsichtbare Fern-Instanz (preload.cjs): kein Live-Modus, kein Zeiger
    formwerkOhneNativ?: boolean; // Windows-Paket ohne natives Addon (preload.cjs)
    __fw?: TestSchnittstelle;
  }
}

export const testmodus = () => typeof window !== "undefined" && window.formwerkTest === true;

export function testSchnittstelleEinrichten(a: TestAnbieter) {
  if (!testmodus()) return;
  const fehler: string[] = [];
  window.addEventListener("error", (e) => fehler.push(String(e.message)));
  window.addEventListener("unhandledrejection", (e) => fehler.push(String(e.reason?.message ?? e.reason)));
  window.__fw = {
    version: 1,
    szene: () => JSON.parse(JSON.stringify(a.szene())),
    // Untätig = der Kern rechnet nicht und zwei Bilder lang hat sich daran nichts geändert
    untaetig: (zeitlimitMs = 30_000) =>
      new Promise((erfuellen, ablehnen) => {
        const ende = performance.now() + zeitlimitMs;
        let ruhig = 0;
        const pruefen = () => {
          ruhig = a.kernBeschaeftigt() ? 0 : ruhig + 1;
          if (ruhig >= 3) return erfuellen();
          if (performance.now() > ende) return ablehnen(new Error(`Kern nach ${zeitlimitMs} ms noch beschäftigt`));
          setTimeout(pruefen, 16);
        };
        pruefen();
      }),
    welt2bild: (p) => a.welt2bild(p),
    kamera: () => a.kamera?.() ?? null,
    leistung,
    anordnungSetzen: (id) => a.anordnungSetzen?.(id),
    schnittSetzen: (z) => a.schnittSetzen?.(z),
    bildPunkt: async (x, y, breite = 400, hoehe = 300) => (await a.bildPunkt?.(x, y, breite, hoehe)) ?? null,
    fehler,
  };
  void import("../kern2/start.ts").then(m => m.kernStarten()).catch(e => fehler.push(String(e)));
}
