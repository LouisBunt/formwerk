// Daten aus einer Plugin-Zelle sicher anfassen (docs/plugins.md#grenzen): Über einen MessagePort bleiben geteilte Zweige
// geteilt – vierzigmal `x = { a: x, b: x }` ineinander ist eine kleine Nachricht, hätte ausgeschrieben aber 2^40 Knoten.
// Wer so etwas ungeprüft ausschreibt (JSON.stringify, String() einer Liste oder einer riesigen Ganzzahl), hält den Kern
// an, und keine Frist greift. Darum hier: Text nur aus einfachen Werten, Größen nur mit begrenzter Arbeit.

import { tr } from "../sprache/sprache.ts";

type Feld = Record<string, unknown>;

// Text aus der Zelle für eine Meldung. Nur Text, Zahl, Wahrheitswert und null/undefined werden zu Text: String() einer
// Liste schriebe sie ganz aus (auch Array(1e9) oder vierzigmal [x, x] ineinander), String() einer riesigen Ganzzahl
// (BigInt, über den Port übertragbar) rechnete erst alle Dezimalstellen aus
export const kurzText = (w: unknown, laenge: number): string =>
  typeof w === "string" ? w.slice(0, laenge) : typeof w === "number" || typeof w === "boolean" || w === null || w === undefined ? String(w).slice(0, laenge) : tr("(kein Text)");

const DATEN_TIEFE = 32; // wie der Vermittler (GRENZEN.tiefe)

/**
 * Untere Schranke der JSON-Länge von Daten aus der Zelle – mit höchstens `grenze` Schritten (besuchte Werte und
 * Schlüssel, auch solche mit undefined, die JSON weglässt; dazu einmal die Schlüsselliste des größten Objekts), gleich
 * wie der Wert gebaut ist. Ein Zweig, der mehrfach eingehängt ist, zählt jedes Mal, so wie JSON ihn ausschriebe: vierzigmal
 * `x = { a: x, b: x }` ist klein zu übertragen (der Port erhält geteilte Zweige), hätte als JSON aber 2^40 Knoten –
 * JSON.stringify VOR der Größenprüfung hielte den Kern an. Dünn besetzte Listen (Array(1e9)) und
 * Kreise laufen genauso ins Budget.
 * Infinity: über der Grenze, tiefer als DATEN_TIEFE oder keine schlichten Daten (nur Listen, schlichte Objekte, Text,
 * Zahl, Wahrheitswert, null/undefined – kein Map, Date, Puffer).
 */
export function datenLaenge(wurzel: unknown, grenze: number): number {
  let summe = 0;
  // Schritte: ein Objekt mit einer Million undefined-Feldern zählt als JSON nur 2 Zeichen, kostet aber jedes Mal eine
  // Million Schritte – als geteilter Zweig tausendfach eingehängt, stünde der Kern trotz kleiner „Länge“
  let arbeit = 0;
  const gehe = (w: unknown, tiefe: number): void => {
    if (++arbeit > grenze) return void (summe = Infinity);
    if (w === null || w === undefined) summe += 4; // "null" (undefined in einem Objekt überspringt schon der Aufrufer)
    else if (typeof w === "string") summe += w.length + 2;
    else if (typeof w === "number") summe += 1;
    else if (typeof w === "boolean") summe += 4;
    else if (typeof w !== "object" || tiefe >= DATEN_TIEFE) summe = Infinity;
    else if (Array.isArray(w)) {
      summe += 1 + Math.max(1, w.length); // Klammern und Kommas – auch die Lücken schriebe JSON aus
      for (let i = 0; i < w.length && summe <= grenze; i++) gehe(w[i], tiefe + 1);
    } else if (Object.prototype.toString.call(w) !== "[object Object]") summe = Infinity;
    else {
      summe += 2;
      const schluessel = Object.keys(w);
      arbeit += schluessel.length;
      if (arbeit > grenze) return void (summe = Infinity);
      for (const k of schluessel) {
        const x = (w as Feld)[k];
        if (x === undefined) continue; // JSON lässt den Schlüssel weg
        summe += k.length + 3;
        if (summe > grenze) return;
        gehe(x, tiefe + 1);
        if (summe > grenze) return;
      }
    }
  };
  gehe(wurzel, 0);
  return summe <= grenze ? summe : Infinity;
}
