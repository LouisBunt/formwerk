// Marken der Fernsteuerung: zurück zu einer festgehaltenen Stelle – aber nie über den Nutzer hinweg – und der
// Probelauf (rechnen, berichten, zurücksetzen). Geteilt von verlauf.zuruecksetzen, stapel.ausfuehren und den
// Probeläufen an befehl.ausfuehren/erzeuger.setzen. Dazu die laufenden Abläufe (unten), auf die der Autosave achtet.
// DOM-frei.

import { signal } from "@preact/signals";
import { type Marke, markeHolen, markeLoesen, markeSetzen, mitHerkunft, schritteSeitMarke, stand, zurMarke } from "../app/zustand.ts";
import { aktiv } from "../befehle/rahmen.ts";
import { FernFehler, type FernKontext, fehlerBild } from "./verteiler.ts";

export type { Marke };

// ── Laufende Abläufe ─────────────────────────────────────────────────────────────────────────────────────
// Ein Ablauf wird als Ganzes übernommen oder verworfen: ein Stapel (auch jedes Abspielen eines Rezepts), ein Probelauf,
// „Rezept ändern“ über alle Teile, die Rezept-Prüfung eines Fern-Befehls. Er setzt zu seiner Marke zurück, wenn er scheitert
// oder nur zur Probe lief – gleich, wer ihn gestartet hat: ein Fern-Client oder der Nutzer selbst (Panel, Regal,
// Direktbearbeitung, Probe beim Beenden einer Aufnahme). Angemeldet ist er, solange er zurücksetzen kann; der Autosave
// sichert so lange keinen Stand, den er noch verwerfen könnte (app/projekt.ts). Eine Marke mit Frist ist nur ein Ablauf,
// während ein Aufruf zu ihr zurücksetzen kann (der offene Befehl mit Rezept-Prüfung); die Aufnahme und verlauf.marke sind
// keine – setzt dort jemand zurück, sichert der Autosave danach gleich neu.
export interface Ablauf {
  readonly marke: Marke;
  readonly auchNutzer: boolean; // setzt auch über Schritte des Nutzers hinweg zurück (sein eigenes Abspielen)
  readonly live: boolean; // läuft in einem Fern-Aufruf des Live-Modus – in dessen Pause ist der Nutzer dran (fern/live.ts)
}
export const laufendeAblaeufe = signal<readonly Ablauf[]>([]);
export function ablaufAnmelden(marke: Marke, o: { kx?: FernKontext; auchNutzer?: boolean } = {}): void {
  laufendeAblaeufe.value = [...laufendeAblaeufe.peek(), { marke, auchNutzer: o.auchNutzer === true, live: o.kx?.live !== undefined }];
}
export function ablaufAbmelden(marke: Marke): void {
  const rest = laufendeAblaeufe.peek().filter((a) => a.marke !== marke);
  if (rest.length < laufendeAblaeufe.peek().length) laufendeAblaeufe.value = rest;
}
// Ein Ablauf mit eigener Marke ohne Frist: ablaufBeginnen setzt sie und meldet ihn an, ablaufBeenden gibt sie frei und meldet
// ihn ab – beides gehört in try/finally, sonst gälte jeder spätere Stand als vorläufig
export function ablaufBeginnen(name: string, o: { kx?: FernKontext; auchNutzer?: boolean } = {}): Marke {
  const m = markeSetzen({ name });
  ablaufAnmelden(m, o);
  return m;
}
export function ablaufBeenden(m: Marke): void {
  markeLoesen(m);
  ablaufAbmelden(m);
}
// Die laufenden Abläufe, die den jetzigen Stand noch verwerfen können – nach den Regeln von zuruecksetzenErlaubt: ihre Marke
// gilt noch (ein anderes Projekt geladen: nicht mehr), nach ihr liegt ein Schritt, und Schritte des Nutzers dazwischen halten
// sie auf, außer bei seinem eigenen Abspielen
export function verwerfendeAblaeufe(): Ablauf[] {
  return laufendeAblaeufe.peek().filter((a) => {
    if (markeHolen(a.marke.id) !== a.marke) return false;
    const seit = schritteSeitMarke(a.marke);
    return !!seit?.length && (a.auchNutzer || !seit.some((e) => e.quelle === "nutzer"));
  });
}

export const fernHerkunft = (kx: FernKontext) => ({ quelle: "fern" as const, client: kx.client.name });
// Abbruch durch den Nutzer (Esc, eigener Befehl): er hat übernommen – dann wird nichts zurückgesetzt
export const DURCH_NUTZER: ReadonlySet<string> = new Set(["nutzer", "neuer_befehl"]);
// Stopp in der Leiste (Live-Modus): nichts halb übernommen – zurücksetzen, auch bei beiFehler „stoppen“
export const DURCH_STOPP = "live_stopp";

// Darf zurückgesetzt werden? Nicht, solange der Nutzer einen Befehl bedient, nicht über seine Schritte nach der Marke und
// nicht, wenn er bis vor die Marke zurückgenommen hat – außer auchNutzer (nur auf seinen ausdrücklichen Wunsch).
export function zuruecksetzenErlaubt(m: Marke, auchNutzer = false): { ok: true } | { ok: false; grund: string; schritte: string[] } {
  const a = aktiv.peek();
  if (a?.quelle === "nutzer") return { ok: false, grund: `Der Nutzer bedient gerade „${a.name}“`, schritte: [] };
  const seit = schritteSeitMarke(m);
  if (auchNutzer) return { ok: true };
  if (seit === null) return { ok: false, grund: "Der Nutzer hat bis vor die Marke zurückgenommen", schritte: [] };
  const seine = seit.filter((e) => e.quelle === "nutzer").map((e) => e.name);
  return seine.length ? { ok: false, grund: `Der Nutzer hat übernommen (${seine.slice(0, 5).join(", ")}${seine.length > 5 ? " …" : ""})`, schritte: seine } : { ok: true };
}

// Zurück zur Marke im Namen des Clients; false, wenn nicht erlaubt (siehe oben) oder die Marke nicht mehr gilt
export function zurueckZurMarke(m: Marke, kx: FernKontext, auchNutzer = false): { ok: true } | { ok: false; grund: string; schritte: string[] } {
  const e = zuruecksetzenErlaubt(m, auchNutzer);
  if (!e.ok) return e;
  if (!mitHerkunft(fernHerkunft(kx), () => zurMarke(m))) return { ok: false, grund: "Die Marke gilt nicht mehr (Projekt gewechselt)", schritte: [] };
  return { ok: true };
}

// Probelauf: f rechnet wie sonst (Ergebnis samt Hülle und Volumen, solange die Objekte noch da sind), danach geht es
// genau zurück zur Marke – ohne Verlaufsschritt. Hat der Nutzer dazwischen übernommen (eigene Schritte, sein Befehl, sein
// Abbruch mit Esc), bleibt es stehen: Warnung bzw. im Fehler zurueckgesetzt: false und grund.
export async function probelauf<T>(kx: FernKontext, f: () => Promise<T>): Promise<T> {
  const m = ablaufBeginnen("Probelauf", { kx });
  try {
    let r: T;
    try {
      r = await f();
    } catch (e) {
      if (!schritteSeitMarke(m)?.length) throw e; // nichts übernommen (oder der Nutzer nahm bis vor die Marke zurück)
      const fb = fehlerBild(e, kx.signal);
      const z = fb.kuerzel === "abgebrochen" && DURCH_NUTZER.has(String(fb.daten?.durch)) ? ({ ok: false, grund: "Der Nutzer hat übernommen (abgebrochen)" } as const) : zurueckZurMarke(m, kx);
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
    ablaufBeenden(m);
  }
}
