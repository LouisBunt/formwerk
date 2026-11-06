// Zeitbudgets (F11 §2) als Test, robust gegen Last: p95 (wie §2 es festlegt; `kennzahl: "median"` für ältere Tests wie
// den Löser-Zeittest W3) aus vielen Läufen nach dem Aufwärmen; liegt er über dem Budget, bis zu zweimal neu messen
// (Lastspitzen anderer Stränge) – die beste Messung zählt. Bei Load > 15 (1-Minuten-
// Mittel) misst der Test nicht, sondern meldet „übersprungen“: auf einer voll ausgelasteten Maschine sagt eine Zeit
// nichts über Formwerk. Darunter wächst das Budget mit der Last, sobald mehr als die halbe Kernzahl belegt ist
// (Faktor Load / (Kerne/2), höchstens bis zur Grenze; 16 Kerne, Load 11 → ×1,38): Gemessen am 3.11. braucht der
// Löser-Zug (200/300) bei Load 9–11 4,4–5,7 ms CPU-Zeit statt < 4 ms – nicht Zeitscheiben, sondern Takt und Cache.
// Die Ausgabe nennt Faktor und Load.
// FORMWERK_ZEITFAKTOR (z. B. 3 in der CI auf geteilten Runnern) vervielfacht jedes Budget zusätzlich – auch die
// festen Zeitgrenzen einzelner Tests (zeitGrenze), etwa F5 Test 20, T4 Drehknopf und die Warte-Fristen in greifen.
import assert from "node:assert/strict";
import { availableParallelism, loadavg } from "node:os";

// Faktor aus FORMWERK_ZEITFAKTOR (≥ 1, sonst 1).
export function zeitFaktor(): number {
  const f = Number(process.env.FORMWERK_ZEITFAKTOR);
  return Number.isFinite(f) && f >= 1 ? f : 1;
}
// Eine feste Zeitgrenze in ms, mit FORMWERK_ZEITFAKTOR vervielfacht.
export const zeitGrenze = (ms: number) => ms * zeitFaktor();

export const LAST_GRENZE = 15;
export interface BudgetOptionen {
  laeufe?: number; // Läufe je Messung (Median), Vorgabe 21
  aufwaermen?: number; // Läufe vorher, Vorgabe 3
  versuche?: number; // Messungen höchstens, Vorgabe 3
  kennzahl?: "p95" | "median"; // Vorgabe p95 (F11 §2)
}
export interface BudgetErgebnis {
  median: number; // beste Kennzahl (p95 bzw. Median) in ms, NaN wenn übersprungen
  mediane: number[]; // Kennzahl je Messung
  uebersprungen?: string;
}
const median = (w: number[]) => w.toSorted((a, b) => a - b)[Math.floor(w.length / 2)];
const p95 = (w: number[]) => w.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(w.length * 0.95) - 1)];
const ms = (x: number) => x.toLocaleString("de-DE", { maximumFractionDigits: 2 });
const last = () => loadavg()[0];
const zuViel = () => (last() > LAST_GRENZE ? `Load ${ms(last())} > ${LAST_GRENZE}` : null);
export const lastFaktor = () => Math.max(1, last() / (availableParallelism() / 2)) * zeitFaktor();

function auswerten(name: string, budget: number, mediane: number[], grund: string | null, kz: string): BudgetErgebnis {
  if (grund) {
    console.log(`  Zeit ${name}: übersprungen – ${grund}${mediane.length ? ` (gemessen ${mediane.map(ms).join(" / ")} ms)` : ""}`);
    return { median: NaN, mediane, uebersprungen: grund };
  }
  const best = Math.min(...mediane);
  const f = lastFaktor();
  const grenze = budget * f;
  const budgetText = `Budget ${ms(budget)} ms${f > 1 ? ` × ${ms(f)} bei Load ${ms(last())}${zeitFaktor() > 1 ? `, FORMWERK_ZEITFAKTOR ${ms(zeitFaktor())}` : ""}` : ""}`;
  console.log(`  Zeit ${name}: ${kz} ${ms(best)} ms (${budgetText}${mediane.length > 1 ? `, Messungen ${mediane.map(ms).join(" / ")}` : ""})`);
  assert.ok(best <= grenze, `${name}: ${kz} ${ms(best)} ms > ${budgetText} (Messungen ${mediane.map(ms).join(" / ")})`);
  return { median: best, mediane };
}

export function zeitBudget(name: string, budget: number, f: () => unknown, o: BudgetOptionen = {}): BudgetErgebnis {
  const { laeufe = 21, aufwaermen = 3, versuche = 3, kennzahl = "p95" } = o;
  const wert = kennzahl === "median" ? median : p95;
  const kz = kennzahl === "median" ? "Median" : "p95";
  const mediane: number[] = [];
  for (let v = 0; v < versuche; v++) {
    const grund = zuViel();
    if (grund) return auswerten(name, budget, mediane, grund, kz);
    for (let i = 0; i < aufwaermen; i++) f();
    const zeiten: number[] = [];
    for (let i = 0; i < laeufe; i++) {
      const t = performance.now();
      f();
      zeiten.push(performance.now() - t);
    }
    mediane.push(wert(zeiten));
    if (mediane.at(-1)! <= budget * lastFaktor()) break;
  }
  return auswerten(name, budget, mediane, Math.min(...mediane) > budget * lastFaktor() ? zuViel() : null, kz);
}

export async function zeitBudgetAsync(name: string, budget: number, f: () => Promise<unknown>, o: BudgetOptionen = {}): Promise<BudgetErgebnis> {
  const { laeufe = 21, aufwaermen = 3, versuche = 3, kennzahl = "p95" } = o;
  const wert = kennzahl === "median" ? median : p95;
  const kz = kennzahl === "median" ? "Median" : "p95";
  const mediane: number[] = [];
  for (let v = 0; v < versuche; v++) {
    const grund = zuViel();
    if (grund) return auswerten(name, budget, mediane, grund, kz);
    for (let i = 0; i < aufwaermen; i++) await f();
    const zeiten: number[] = [];
    for (let i = 0; i < laeufe; i++) {
      const t = performance.now();
      await f();
      zeiten.push(performance.now() - t);
    }
    mediane.push(wert(zeiten));
    if (mediane.at(-1)! <= budget * lastFaktor()) break;
  }
  return auswerten(name, budget, mediane, Math.min(...mediane) > budget * lastFaktor() ? zuViel() : null, kz);
}
