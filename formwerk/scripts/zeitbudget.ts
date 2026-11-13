// Zeitbudgets (F11 §2) als Test, robust gegen Last: p95 (wie §2 es festlegt; `kennzahl: "median"` für ältere Tests wie
// den Löser-Zeittest W3) aus vielen Läufen nach dem Aufwärmen; liegt er über dem Budget, bis zu zweimal neu messen
// (Lastspitzen anderer Stränge) – die beste Messung zählt. Bei Load > 15 (1-Minuten-
// Mittel) misst der Test nicht, sondern meldet „übersprungen“: auf einer voll ausgelasteten Maschine sagt eine Zeit
// nichts über Formwerk. Darunter wächst das Budget mit der Last, sobald mehr als die halbe Kernzahl belegt ist
// (Faktor Load / (Kerne/2), höchstens bis zur Grenze; 16 Kerne, Load 11 → ×1,38): Gemessen am 3.11. braucht der
// Löser-Zug (200/300) bei Load 9–11 4,4–5,7 ms CPU-Zeit statt < 4 ms – nicht Zeitscheiben, sondern Takt und Cache.
// Die Ausgabe nennt Faktor und Load.
// FORMWERK_ZEITFAKTOR (z. B. 3 in der CI auf geteilten Runnern) vervielfacht jedes Budget zusätzlich – auch die
// festen Zeitgrenzen einzelner Tests (zeitGrenze). F5 Test 20 und T4 Drehknopf prüfen seit 1.1 die wirksame Dauer
// (dauerGrenze, CPU- statt Wandzeit unter Last, Lastfaktor gedeckelt), die Warte-Fristen in greifen zählen nur eigene
// Wartezeit (warteFrist).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism, loadavg } from "node:os";

// Faktor aus FORMWERK_ZEITFAKTOR (≥ 1, sonst 1).
export function zeitFaktor(): number {
  const f = Number(process.env.FORMWERK_ZEITFAKTOR);
  return Number.isFinite(f) && f >= 1 ? f : 1;
}
// Eine feste Zeitgrenze in ms, mit FORMWERK_ZEITFAKTOR vervielfacht.
export const zeitGrenze = (ms: number) => ms * zeitFaktor();

// ── Feste Grenzen robust gegen Last (1.1) ─────────────────────────────────────────────────────────────────
// Eine Bauzeit (F5 Test 20, T4 Drehknopf) misst Wandzeit und Rechenzeit. Die Rechenzeit wächst nicht, wenn andere
// Prozesse die Kerne belegen – die Wandzeit schon. Rechenzeit = CPU-Zeit aller Threads des Prozesses außer den
// Helfern von V8 (Übersetzen, Aufräumen nebenher – Linux: /proc/self/task/*/schedstat und comm): Haupt-Thread, Worker
// (der Kern rechnet in einem, WASM wie nativ) und Threads des nativen Kerns zählen. Die Prozess-CPU taugt nicht, weil V8
// nebenher WASM übersetzt (gemessen F5 Test 20, WASM: Wand 1,1 s, Prozess-CPU 2,8 s); der fleißigste Thread allein auch
// nicht, weil die Arbeit zwischen Haupt-Thread und Kern-Worker wandert (nativ: Thread 0,22 s, Arbeit 0,43 s).
// Geprüft wird die wirksame Dauer min(Wand, Rechenzeit): unbelastet ist das etwa die Wandzeit, unter Last die
// Rechenzeit. Eine echte Verlangsamung wächst in beiden und fällt weiter auf; was unter Last bleibt (Takt, Cache, belegte
// SMT-Geschwister: am 3.11. ×1,1–1,4 bei Load 9–11), gleicht der Rechen-Lastfaktor aus – der Lastfaktor von zeitBudget,
// aber gedeckelt bei RECHEN_LAST_MAX: Rechenzeit wächst nicht mit der Last wie die Wandzeit (Review: bei Load 21 hätte der
// volle Faktor ×2,63 aus „< 2 s“ ein „< 5,3 s“ gemacht). Ohne /proc gilt die Prozess-CPU.
export interface Dauer {
  wand: number; // ms
  cpu: number; // ms Rechenzeit (ohne V8-Helfer; ohne /proc: ganzer Prozess)
  prozess: number; // ms, alle Threads (Nutzer + System)
}
// V8-Helfer-Threads (Node benennt sie so): ihre Zeit zählt nicht als Rechenzeit
export const V8_HELFER = /^(node-V8Worker|DelayedTaskSche|SignalInspector)/;
export type ThreadZeiten = ReadonlyMap<string, { name: string; ms: number }>;
const prozessMs = () => {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1000;
};
// Laufzeit je Thread in ms (erste Zahl in schedstat: Zeit auf der CPU, ns) mit Namen; null ohne /proc
function threadZeiten(): ThreadZeiten | null {
  try {
    const aus = new Map<string, { name: string; ms: number }>();
    for (const t of readdirSync("/proc/self/task")) {
      try {
        aus.set(t, { name: readFileSync(`/proc/self/task/${t}/comm`, "utf8").trim(), ms: Number(readFileSync(`/proc/self/task/${t}/schedstat`, "utf8").split(" ")[0]) / 1e6 });
      } catch {
        // Thread eben beendet
      }
    }
    return aus.size ? aus : null;
  } catch {
    return null;
  }
}
// Rechenzeit zwischen zwei Ablesungen (rein): Summe der Zuwächse ohne V8-Helfer; ein neuer Thread zählt ab 0, ein
// inzwischen beendeter fällt weg (seine Zeit ist nicht mehr lesbar)
export function rechenzeit(vorher: ThreadZeiten, nachher: ThreadZeiten): number {
  let summe = 0;
  for (const [t, x] of nachher) if (!V8_HELFER.test(x.name)) summe += Math.max(0, x.ms - (vorher.get(t)?.ms ?? 0));
  return summe;
}
// Startet eine Messung; der Aufruf des Ergebnisses liefert die Dauer seit dem Start
export function uhrStarten(): () => Dauer {
  const w0 = performance.now(), p0 = prozessMs(), t0 = threadZeiten();
  return () => {
    const wand = performance.now() - w0, prozess = prozessMs() - p0, t1 = t0 && threadZeiten();
    return { wand, cpu: t0 && t1 ? rechenzeit(t0, t1) : prozess, prozess };
  };
}
export const wirksam = (d: Dauer) => Math.min(d.wand, d.cpu);
// Stoppuhr in ms für Bau-Optionen (werkzeuge/drehknopf.ts KnopfBau.stoppuhr): misst die wirksame Dauer
export const wirksameStoppuhr = (): (() => number) => {
  const u = uhrStarten();
  return () => wirksam(u());
};
// Grenze für eine wirksame Dauer: ms × FORMWERK_ZEITFAKTOR × Rechen-Lastfaktor (ab halber Kernzahl belegt, höchstens
// RECHEN_LAST_MAX). Rein (Load und Kernzahl als Eingabe), damit der Test eine Last vorgeben kann.
export const RECHEN_LAST_MAX = 1.5;
export const rechenLastFaktor = (load: number, kerne: number) => Math.min(RECHEN_LAST_MAX, Math.max(1, load / (kerne / 2)));
export const dauerGrenzeBei = (ms: number, load: number, kerne: number) => ms * rechenLastFaktor(load, kerne) * zeitFaktor();
export const dauerGrenze = (ms: number) => dauerGrenzeBei(ms, last(), availableParallelism());
export const rechenLastJetzt = () => rechenLastFaktor(last(), availableParallelism());
export function dauerText(d: Dauer): string {
  const f = rechenLastJetzt();
  return `${ms(wirksam(d))} ms (Wand ${ms(d.wand)}, CPU ${ms(d.cpu)}, Prozess ${ms(d.prozess)}${f > 1 ? `, Rechen-Lastfaktor ${ms(f)} bei Load ${ms(last())}` : ""})`;
}

// Warte-Frist (greifen Gr4 u. a.): zählt nur die Zeit, in der die Warteschleife zum Zug kommt. Eine Runde (Abfrage +
// kurzer Schlaf) zählt höchstens RUNDE_MS; was eine Runde unter Last länger dauert (Zeitscheiben, GC, synchrone
// Kernarbeit im selben Thread), verlängert die Frist. Ein echtes Hängen – die Schleife läuft, das Ereignis kommt nie –
// fällt nach ms × FORMWERK_ZEITFAKTOR auf, spätestens aber nach dem Zwanzigfachen in Wandzeit.
const RUNDE_MS = 10;
export function warteFrist(ms: number): { abgelaufen(): boolean; gezaehlt(): number } {
  const start = performance.now();
  let gezaehlt = 0, letzt = start;
  return {
    abgelaufen() {
      const jetzt = performance.now();
      gezaehlt += Math.min(jetzt - letzt, RUNDE_MS);
      letzt = jetzt;
      return gezaehlt > zeitGrenze(ms) || jetzt - start > 20 * zeitGrenze(ms);
    },
    gezaehlt: () => gezaehlt,
  };
}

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
