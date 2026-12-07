// Test-Schnittstelle `window.__fw` für die Playwright-E2E-Tests (e2e/). Nur im Testmodus: Electron startet
// mit FORMWERK_TEST=1, das Preload meldet das als `window.formwerkTest`. In der normalen App gibt es sie nicht.
//
// Die Oberfläche meldet ihre Teile an (szene, untaetig, welt2bild) – so überlebt die Schnittstelle einen
// Umbau der Oberfläche, die Tests sprechen immer dieselben Funktionen an.

import type { KernV2 } from "../kern2/protokoll.ts";
import { leistung, type Leistungsdaten } from "./leistung.ts";
import { tr } from "../sprache/sprache.ts";

export type Punkt3 = [number, number, number];

export interface TestAnbieter {
  szene(): unknown; // JSON-taugliche Momentaufnahme: Objekte, Volumen, Anzahlen, IDs
  kernBeschaeftigt(): boolean;
  bildStand?(): { ansicht: number; bild: number } | null; // aktive Ansicht und ihr Zähler fertig gezeichneter Bilder (null: keine Ansicht) – für untaetig
  welt2bild(p: Punkt3): { x: number; y: number } | null; // Fensterkoordinaten (clientX/Y) oder null hinter der Kamera
  kamera?(): { position: Punkt3; ziel: Punkt3; fov: number; ortho: boolean } | null;
  kameraSetzen?(position: Punkt3, ziel: Punkt3): Promise<void>; // Kamera ohne Fahrt setzen (Ortho: gleichwertige Perspektive)
  anordnungSetzen?(id: string): void; // Anordnung wählen (Werkstatt, Werkbank, Geführt, Klassisch)
  schnittSetzen?(z: number | null): void; // Schnittregler auf Höhe z (mm) bzw. aus
  bildPunkt?(x: number, y: number, breite: number, hoehe: number): Promise<[number, number, number] | null>; // Fern-Bild der aktuellen Ansicht: Farbe eines Bildpunkts
}

export interface TestSchnittstelle {
  version: 1;
  kern?: KernV2;
  szene(): unknown;
  untaetig(zeitlimitMs?: number): Promise<void>;
  welt2bild(p: Punkt3): { x: number; y: number } | null;
  kamera(): { position: Punkt3; ziel: Punkt3; fov: number; ortho: boolean } | null; // Projektion der Ansicht
  kameraSetzen(position: Punkt3, ziel: Punkt3): Promise<void>; // Kamera ohne Fahrt setzen (Navigationstests)
  leistung(): Leistungsdaten;
  anordnungSetzen(id: string): void;
  schnittSetzen(z: number | null): void;
  bildPunkt(x: number, y: number, breite?: number, hoehe?: number): Promise<[number, number, number] | null>; // Bild wie für Vorschaubild und MCP (nie mit Schnitt)
  fehler: string[]; // gesammelte unbehandelte Fehler der Seite
}

declare global {
  interface Window {
    formwerkTest?: boolean;
    formwerkWillkommen?: boolean; // E2E: Willkommensschritt trotz Testmodus (preload.cjs, FORMWERK_WILLKOMMEN=1)
    formwerkUnsichtbar?: boolean; // eigene unsichtbare Fern-Instanz (preload.cjs): kein Live-Modus, kein Zeiger
    formwerkOhneNativ?: boolean; // kein natives Addon oder FORMWERK_OHNE_NATIV=1 (preload.cjs)
    formwerkKernKennung?: string; // 12 Zeichen der Bau-Kennung des nativen Kerns (preload.cjs) – für „Über Formwerk“
    __fw?: TestSchnittstelle;
  }
}

export const testmodus = () => typeof window !== "undefined" && window.formwerkTest === true;
export const willkommenTest = () => typeof window !== "undefined" && window.formwerkWillkommen === true;

export function testSchnittstelleEinrichten(a: TestAnbieter) {
  if (!testmodus()) return;
  const fehler: string[] = [];
  window.addEventListener("error", (e) => fehler.push(String(e.message)));
  window.addEventListener("unhandledrejection", (e) => fehler.push(String(e.reason?.message ?? e.reason)));
  window.__fw = {
    version: 1,
    szene: () => JSON.parse(JSON.stringify(a.szene())),
    // Untätig = der Kern rechnet nicht, drei Prüfungen lang hat sich daran nichts geändert UND die Ansicht hat seither
    // zwei Bilder fertig gezeichnet. Die Prüfung läuft über einen Zeitgeber, die Ansicht über Bilder: Greifer-Lage,
    // Kamerafahrt (kameraBewegt) und Hover entstehen erst im nächsten Bild. Ohne die Bild-Bedingung kam `untaetig` auf
    // langsamen Rechnern (CI, SwiftShader) zurück, bevor ein Bild lief – der Test las den Greifer vom Stand davor
    // (1.1.1). Zeichnet die Ansicht nicht (keine Ansicht, verdecktes Fenster), genügen 2 s Ruhe.
    untaetig: (zeitlimitMs = 30_000) =>
      new Promise((erfuellen, ablehnen) => {
        const beginn = performance.now();
        const ende = beginn + zeitlimitMs;
        let ruhig = 0;
        const ohneBild = Math.min(2000, zeitlimitMs / 2); // so lange Ruhe genügt, wenn die Ansicht nicht zeichnet
        let ab = a.bildStand?.() ?? null; // Ansicht und Bildzähler beim Aufruf bzw. bei der letzten Unruhe
        let seit = beginn;
        const pruefen = () => {
          const jetzt = performance.now();
          const nun = a.bildStand?.() ?? null;
          const beschaeftigt = a.kernBeschaeftigt();
          // neu zählen: der Kern rechnet, oder die Ansicht kam, ging oder ist eine andere (Anordnungswechsel)
          if (beschaeftigt || nun?.ansicht !== ab?.ansicht) {
            ab = nun;
            seit = jetzt;
          }
          ruhig = beschaeftigt ? 0 : ruhig + 1;
          const bilder = nun && ab ? nun.bild - ab.bild : null;
          if (ruhig >= 3 && (bilder === null || bilder >= 2 || jetzt - seit > ohneBild)) return erfuellen();
          if (jetzt > ende) return ablehnen(new Error(ruhig < 3 ? tr`Kern nach ${zeitlimitMs} ms noch beschäftigt` : tr`Ansicht hat nach ${zeitlimitMs} ms noch kein Bild gezeichnet`));
          setTimeout(pruefen, 16);
        };
        pruefen();
      }),
    welt2bild: (p) => a.welt2bild(p),
    kamera: () => a.kamera?.() ?? null,
    kameraSetzen: async (position, ziel) => void (await a.kameraSetzen?.(position, ziel)),
    leistung,
    anordnungSetzen: (id) => a.anordnungSetzen?.(id),
    schnittSetzen: (z) => a.schnittSetzen?.(z),
    bildPunkt: async (x, y, breite = 400, hoehe = 300) => (await a.bildPunkt?.(x, y, breite, hoehe)) ?? null,
    fehler,
  };
  void import("../kern2/start.ts").then(m => m.kernStarten()).catch(e => fehler.push(String(e)));
}
