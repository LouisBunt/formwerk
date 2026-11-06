// Marken der Fernsteuerung (F12 B3/B4): zurück zu einer festgehaltenen Stelle – aber nie über Louis hinweg – und der
// Probelauf (rechnen, berichten, zurücksetzen). Geteilt von verlauf.zuruecksetzen, stapel.ausfuehren und den
// Probeläufen an befehl.ausfuehren/erzeuger.setzen. DOM-frei.

import { type Marke, markeLoesen, markeSetzen, mitHerkunft, schritteSeitMarke, stand, zurMarke } from "../app/zustand.ts";
import { aktiv } from "../befehle/rahmen.ts";
import { FernFehler, type FernKontext, fehlerBild } from "./verteiler.ts";

export type { Marke };

export const fernHerkunft = (kx: FernKontext) => ({ quelle: "fern" as const, client: kx.client.name });
// Abbruch durch Louis (Esc, eigener Befehl): er hat übernommen – dann wird nichts zurückgesetzt (§B4)
export const DURCH_LOUIS: ReadonlySet<string> = new Set(["nutzer", "neuer_befehl"]);
// Stopp in der Leiste (Live-Modus): nichts halb übernommen – zurücksetzen, auch bei beiFehler „stoppen“
export const DURCH_STOPP = "live_stopp";

// Darf zurückgesetzt werden? Nicht, solange Louis einen Befehl bedient, nicht über seine Schritte nach der Marke und
// nicht, wenn er bis vor die Marke zurückgenommen hat – außer auchNutzer (nur auf seinen ausdrücklichen Wunsch).
export function zuruecksetzenErlaubt(m: Marke, auchNutzer = false): { ok: true } | { ok: false; grund: string; schritte: string[] } {
  const a = aktiv.peek();
  if (a?.quelle === "nutzer") return { ok: false, grund: `Louis bedient gerade „${a.name}“`, schritte: [] };
  const seit = schritteSeitMarke(m);
  if (auchNutzer) return { ok: true };
  if (seit === null) return { ok: false, grund: "Louis hat bis vor die Marke zurückgenommen", schritte: [] };
  const seine = seit.filter((e) => e.quelle === "nutzer").map((e) => e.name);
  return seine.length ? { ok: false, grund: `Louis hat übernommen (${seine.slice(0, 5).join(", ")}${seine.length > 5 ? " …" : ""})`, schritte: seine } : { ok: true };
}

// Zurück zur Marke im Namen des Clients; false, wenn nicht erlaubt (siehe oben) oder die Marke nicht mehr gilt
export function zurueckZurMarke(m: Marke, kx: FernKontext, auchNutzer = false): { ok: true } | { ok: false; grund: string; schritte: string[] } {
  const e = zuruecksetzenErlaubt(m, auchNutzer);
  if (!e.ok) return e;
  if (!mitHerkunft(fernHerkunft(kx), () => zurMarke(m))) return { ok: false, grund: "Die Marke gilt nicht mehr (Projekt gewechselt)", schritte: [] };
  return { ok: true };
}

// Probelauf: f rechnet wie sonst (Ergebnis samt Hülle und Volumen, solange die Objekte noch da sind), danach geht es
// genau zurück zur Marke – ohne Verlaufsschritt. Hat Louis dazwischen übernommen (eigene Schritte, sein Befehl, sein
// Abbruch mit Esc), bleibt es stehen: Warnung bzw. im Fehler zurueckgesetzt: false und grund.
export async function probelauf<T>(kx: FernKontext, f: () => Promise<T>): Promise<T> {
  const m = markeSetzen({ name: "Probelauf" });
  try {
    let r: T;
    try {
      r = await f();
    } catch (e) {
      if (!schritteSeitMarke(m)?.length) throw e; // nichts übernommen (oder Louis nahm bis vor die Marke zurück)
      const fb = fehlerBild(e, kx.signal);
      const z = fb.kuerzel === "abgebrochen" && DURCH_LOUIS.has(String(fb.daten?.durch)) ? ({ ok: false, grund: "Louis hat übernommen (abgebrochen)" } as const) : zurueckZurMarke(m, kx);
      if (z.ok) throw e;
      throw new FernFehler(fb.kuerzel, `${fb.text} – Probelauf nicht zurückgesetzt: ${z.grund}`, { ...fb.daten, zurueckgesetzt: false, grund: z.grund });
    }
    const zurueck = schritteSeitMarke(m)?.length === 0 ? ({ ok: true } as const) : zurueckZurMarke(m, kx);
    if (r && typeof r === "object") {
      const o = r as Record<string, unknown>;
      o.probelauf = true;
      o.stand = stand.peek();
      const w = Array.isArray(o.warnungen) ? [...(o.warnungen as string[])] : [];
      w.push(zurueck.ok ? "Probelauf – zurückgesetzt, nichts übernommen" : `Probelauf nicht zurückgesetzt: ${zurueck.grund} – die Schritte bleiben`);
      o.warnungen = w;
    }
    return r;
  } finally {
    markeLoesen(m);
  }
}
