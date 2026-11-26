// Zeitbudgets als Test, robust gegen Last: p95 (die Vorgabe; `kennzahl: "median"` für ältere Tests wie den
// Löser-Zeittest W3) aus vielen Läufen nach dem Aufwärmen; liegt er über dem Budget, bis zu zweimal neu messen
// (Lastspitzen anderer Prozesse) – die beste Messung zählt. Bei Load > 15 (1-Minuten-
// Mittel) misst der Test nicht, sondern meldet „übersprungen“: auf einer voll ausgelasteten Maschine sagt eine Zeit
// nichts über Formwerk. Darunter wächst das Budget mit der Last (lastFaktorBei: ab einem Viertel der Kernzahl linear bis
// ×1,8 bei der halben Kernzahl, darüber Load / (Kerne/2)). Gemessen mit 16 logischen Kernen: der Löser-Zug (200/300)
// braucht bei Load 5–6 etwa 3,4–4,5 ms, bei Load 9–10 6,0–6,2 ms und bei Load 14 6,1–7,5 ms – nicht Zeitscheiben (die
// Zeit ist CPU-Zeit), sondern Takt, Cache und die belegten SMT-Geschwister der logischen Kerne. Die Last wird als das
// Größere aus dem 1-Minuten-Mittel und den gerade lauffähigen Prozessen genommen: das Mittel hinkt einer neu
// einsetzenden Last um Sekunden hinterher.
// Die Ausgabe nennt Faktor und Load.
// FORMWERK_ZEITFAKTOR (z. B. 3 in der CI auf geteilten Runnern) vervielfacht jedes Budget zusätzlich – auch die
// festen Zeitgrenzen einzelner Tests (zeitGrenze). Die Gehäuse-Matrix und T4 Drehknopf prüfen seit 1.1 die wirksame
// Dauer (dauerGrenze, CPU- statt Wandzeit unter Last, Lastfaktor gedeckelt), die Warte-Fristen in greifen zählen nur
// eigene Wartezeit (warteFrist).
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
// Eine Bauzeit (Gehäuse-Matrix, T4 Drehknopf) misst Wandzeit und Rechenzeit. Die Rechenzeit wächst nicht, wenn andere
// Prozesse die Kerne belegen – die Wandzeit schon. Rechenzeit = CPU-Zeit aller Threads des Prozesses außer den
// Helfern von V8 (Übersetzen, Aufräumen nebenher – Linux: /proc/self/task/*/schedstat und comm): Haupt-Thread, Worker
// (der Kern rechnet in einem, WASM wie nativ) und Threads des nativen Kerns zählen. Die Prozess-CPU taugt nicht, weil V8
// nebenher WASM übersetzt (gemessen an der Gehäuse-Matrix, WASM: Wand 1,1 s, Prozess-CPU 2,8 s); der fleißigste Thread
// allein auch nicht, weil die Arbeit zwischen Haupt-Thread und Kern-Worker wandert (nativ: Thread 0,22 s, Arbeit
// 0,43 s). Geprüft wird die wirksame Dauer min(Wand, Rechenzeit): unbelastet ist das etwa die Wandzeit, unter Last die
// Rechenzeit. Eine echte Verlangsamung wächst in beiden und fällt weiter auf; was unter Last bleibt (Takt, Cache, belegte
// SMT-Geschwister: gemessen ×1,1–1,4 bei Load 9–11), gleicht der Rechen-Lastfaktor aus – der Lastfaktor von zeitBudget,
// aber gedeckelt bei RECHEN_LAST_MAX: Rechenzeit wächst nicht mit der Last wie die Wandzeit (bei Load 21 hätte der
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
// Stoppuhr in ms (scripts/drehknopf-test.ts: Bau des Drehknopf-Plugins über die Zelle): misst die wirksame Dauer
export const wirksameStoppuhr = (): (() => number) => {
  const u = uhrStarten();
  return () => wirksam(u());
};
// Grenze für eine wirksame Dauer: ms × FORMWERK_ZEITFAKTOR × Rechen-Lastfaktor. Rein (Load und Kernzahl als Eingabe),
// damit der Test eine Last vorgeben kann. Der Faktor steigt ab einem Viertel der Kernzahl linear und erreicht
// RECHEN_LAST_MAX bei drei Vierteln: Rechenzeit wächst unter Last schon, bevor die halbe Zahl der (logischen) Kerne
// belegt ist – sie teilen sich die physischen, und der Takt sinkt. Gemessen mit 16 logischen Kernen bei Load 6–9:
// Drehknopf T4 507–544 ms statt 451 ms im Leerlauf (×1,12–1,21); mit dem alten Faktor (1 bis Load 8) riss das Budget
// von 500 ms bei jedem Lauf neben anderer Arbeit. Im Leerlauf (Load unter einem Viertel) gilt das Budget unverändert.
export const RECHEN_LAST_MAX = 1.5;
export const rechenLastFaktor = (load: number, kerne: number) => Math.min(RECHEN_LAST_MAX, Math.max(1, 1 + ((RECHEN_LAST_MAX - 1) * (load - kerne / 4)) / (kerne / 2)));
export const dauerGrenzeBei = (ms: number, load: number, kerne: number) => ms * rechenLastFaktor(load, kerne) * zeitFaktor();
export const dauerGrenze = (ms: number) => dauerGrenzeBei(ms, lastJetzt(), availableParallelism());
export const rechenLastJetzt = () => rechenLastFaktor(lastJetzt(), availableParallelism());
export function dauerText(d: Dauer): string {
  const f = rechenLastJetzt();
  return `${ms(wirksam(d))} ms (Wand ${ms(d.wand)}, CPU ${ms(d.cpu)}, Prozess ${ms(d.prozess)}${f > 1 ? `, Rechen-Lastfaktor ${ms(f)} bei Load ${ms(lastJetzt())}` : ""})`;
}

// Warte-Frist (greifen-test u. a.): zählt nur die Zeit, in der die Warteschleife zum Zug kommt. Eine Runde (Abfrage +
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

// Wartet, bis `ruhig()` mindestens `ms` lang ohne Unterbrechung gilt (Abklingen von Aufräumarbeit, Vorschau und
// Entprellern). Wie warteFrist zählt die Zeit nur, solange die Schleife zum Zug kommt (eine Runde höchstens RUNDE_MS):
// unter Last dehnt sich das Ruhefenster mit, statt zu früh „ruhig“ zu melden. Gilt `ruhig()` nie, wirft sie nach der
// Frist (Vorgabe 20 s, nach warteFrist).
export async function warteRuhig(ruhig: () => boolean, ms: number, was: string, frist = 20000): Promise<void> {
  const grenze = warteFrist(frist);
  let still = 0, letzt = performance.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 2));
    const jetzt = performance.now();
    if (ruhig()) {
      still += Math.min(jetzt - letzt, RUNDE_MS);
      if (still >= ms) return;
    } else still = 0;
    letzt = jetzt;
    if (grenze.abgelaufen()) throw new Error(`Zeitüberschreitung: ${was} wird nicht ruhig`);
  }
}

export const LAST_GRENZE = 15;
export interface BudgetOptionen {
  laeufe?: number; // Läufe je Messung (Median), Vorgabe 21
  aufwaermen?: number; // Läufe vorher, Vorgabe 3
  versuche?: number; // Messungen höchstens, Vorgabe 3
  kennzahl?: "p95" | "median"; // Vorgabe p95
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
// Lauffähige Prozesse jetzt (4. Feld von /proc/loadavg, ohne den eigenen); 0 ohne /proc
function laufbereit(): number {
  try {
    const r = Number(readFileSync("/proc/loadavg", "utf8").split(" ")[3].split("/")[0]);
    return Number.isFinite(r) ? Math.max(0, r - 1) : 0;
  } catch {
    return 0;
  }
}
// Last für den Ausgleich: das Größere aus 1-Minuten-Mittel und den jetzt lauffähigen Prozessen
const lastJetzt = () => Math.max(last(), laufbereit());
// Faktor, um den eine Rechenzeit bei dieser Last länger dauern darf (rein, Load und Kernzahl als Eingabe): 1 bis zu einem
// Viertel der Kernzahl, dann linear auf LAST_RAMPE_MAX bei der halben Kernzahl (die logischen Kerne teilen sich die
// physischen und den Takt: gemessen ×1,6–1,85 bei Load 9–14), darüber Load / (Kerne/2).
export const LAST_RAMPE_MAX = 1.8;
export const lastFaktorBei = (load: number, kerne: number) => Math.max(1, Math.min(LAST_RAMPE_MAX, 1 + ((LAST_RAMPE_MAX - 1) * (load - kerne / 4)) / (kerne / 4)), load / (kerne / 2));
export const lastFaktor = () => lastFaktorBei(lastJetzt(), availableParallelism()) * zeitFaktor();

function auswerten(name: string, budget: number, mediane: number[], grund: string | null, kz: string): BudgetErgebnis {
  if (grund) {
    console.log(`  Zeit ${name}: übersprungen – ${grund}${mediane.length ? ` (gemessen ${mediane.map(ms).join(" / ")} ms)` : ""}`);
    return { median: NaN, mediane, uebersprungen: grund };
  }
  const best = Math.min(...mediane);
  const f = lastFaktor();
  const grenze = budget * f;
  const budgetText = `Budget ${ms(budget)} ms${f > 1 ? ` × ${ms(f)} bei Load ${ms(lastJetzt())}${zeitFaktor() > 1 ? `, FORMWERK_ZEITFAKTOR ${ms(zeitFaktor())}` : ""}` : ""}`;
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
