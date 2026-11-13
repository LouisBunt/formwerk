// Zeit-Helfer der Tests (scripts/zeitbudget.ts, 1.1): wirksame Dauer min(Wand, Rechenzeit) und Warte-Frist, die nur eigene
// Wartezeit zählt. Geprüft wird, dass Warten nicht als Arbeit zählt, Arbeit aber voll – und dass eine Frist unter
// simulierter Last (der Prozess kommt nicht dran) länger hält, ein echtes Hängen aber nach der Frist auffällt.
//   node scripts/zeitbudget-test.ts
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { availableParallelism, loadavg } from "node:os";
import { dauerGrenze, dauerGrenzeBei, lastFaktor, RECHEN_LAST_MAX, rechenzeit, type ThreadZeiten, uhrStarten, V8_HELFER, warteFrist, wirksam, zeitFaktor } from "./zeitbudget.ts";

let n = 0;
async function test(name: string, f: () => unknown) {
  await f();
  n++;
  console.log(`✓ ${name}`);
}
const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Feste Arbeit im Hauptthread (n Schritte) – unter Last dauert sie in Wandzeit länger, in CPU-Zeit kaum
let senke = 0;
const rechnen = (n: number) => {
  let x = 0;
  for (let i = 0; i < n; i++) x += Math.sqrt(x + i);
  senke += x;
};
const MIO = 1_000_000;

await test("wirksame Dauer: Warten zählt nicht (CPU ≈ 0), Rechnen zählt (CPU ≈ Wand)", async () => {
  const u1 = uhrStarten();
  await schlaf(120);
  const d1 = u1();
  assert.ok(d1.wand >= 100, `Wand ${d1.wand}`);
  assert.ok(wirksam(d1) < 40, `Schlaf zählt als ${wirksam(d1)} ms`);
  const u2 = uhrStarten();
  rechnen(40 * MIO);
  const d2 = u2();
  assert.ok(d2.cpu <= d2.wand * 1.2 + 5, `ein Thread: CPU ${d2.cpu} ≤ Wand ${d2.wand}`);
  assert.ok(wirksam(d2) >= 0.8 * d2.cpu && wirksam(d2) > 10 * wirksam(d1) + 10, `Rechnen zählt nur ${wirksam(d2)} ms (CPU ${d2.cpu})`);
});

await test("Rechenzeit (rein): Summe der Zuwächse, ohne V8-Helfer; neuer Thread ab 0, beendeter fällt weg", () => {
  const t = (x: [string, string, number][]): ThreadZeiten => new Map(x.map(([id, name, ms]) => [id, { name, ms }]));
  const vorher = t([["1", "node-MainThread", 100], ["2", "node-V8Worker", 50], ["3", "WorkerThread", 10], ["4", "WorkerThread", 7]]);
  const nachher = t([["1", "node-MainThread", 130], ["2", "node-V8Worker", 900], ["3", "WorkerThread", 210], ["5", "libuv-worker", 5]]);
  assert.equal(rechenzeit(vorher, nachher), 30 + 200 + 5); // der übersetzende V8-Helfer (+850) zählt nicht
  assert.ok(V8_HELFER.test("DelayedTaskSche") && !V8_HELFER.test("WorkerThread") && !V8_HELFER.test("node-MainThread"));
});

await test("Arbeit wandert zwischen Haupt-Thread und Worker (wie zum Kern): beide zählen, Rechenzeit ≈ Wand", async () => {
  const w = new Worker("const { parentPort } = require('node:worker_threads'); parentPort.on('message', (n) => { let x = 0; for (let i = 0; i < n; i++) x += Math.sqrt(x + i); parentPort.postMessage(x); });", { eval: true });
  await new Promise((r) => w.once("online", r));
  const runde = (n: number) => new Promise((r) => (w.once("message", r), w.postMessage(n)));
  await runde(MIO); // aufwärmen
  const u = uhrStarten();
  for (let i = 0; i < 3; i++) {
    rechnen(10 * MIO);
    await runde(10 * MIO);
  }
  const d = u();
  await w.terminate();
  if (!existsSync("/proc/self/task")) return console.log("  ohne /proc: nur Prozess-CPU");
  // nacheinander gerechnet: Rechenzeit ≤ Wand, aber deutlich mehr als die Hälfte (sonst zählte nur ein Thread)
  assert.ok(d.cpu <= d.wand * 1.2 + 5, `Rechenzeit ${d.cpu} ≤ Wand ${d.wand}`);
  assert.ok(d.cpu >= 0.75 * Math.min(d.wand, d.prozess), `Rechenzeit ${d.cpu} zählt beide Threads (Wand ${d.wand}, Prozess ${d.prozess})`);
});

await test("Aussagekraft: doppelte Arbeit → doppelte wirksame Dauer (± Rauschen)", () => {
  const messen = (n: number) => {
    const u = uhrStarten();
    rechnen(n);
    return wirksam(u());
  };
  messen(10 * MIO); // aufwärmen
  const a = Math.min(messen(20 * MIO), messen(20 * MIO)), b = Math.min(messen(40 * MIO), messen(40 * MIO));
  assert.ok(b / a > 1.5 && b / a < 2.6, `${a} → ${b}`);
});

await test("dauerGrenze: Rechen-Lastfaktor ab halber Kernzahl, gedeckelt bei 1,5 – eine Verlangsamung ×2,6 fällt auch bei Load 21 auf (Review)", () => {
  const z = zeitFaktor();
  // 16 Kerne: bis Load 8 kein Zuschlag, Load 10 → ×1,25, ab Load 12 gedeckelt (früher Load 21 → ×2,63)
  assert.equal(dauerGrenzeBei(1000, 4, 16), 1000 * z);
  assert.equal(dauerGrenzeBei(1000, 10, 16), 1250 * z);
  assert.equal(dauerGrenzeBei(1000, 21, 16), 1000 * RECHEN_LAST_MAX * z);
  assert.equal(dauerGrenzeBei(1000, 30, 16), 1000 * RECHEN_LAST_MAX * z);
  // Bau-Ziel 2 s (F5 Test 20) bei Load 21: früher waren 5,26 s erlaubt – eine 2,6-fache Verlangsamung blieb unbemerkt
  assert.ok(dauerGrenzeBei(2000, 21, 16) < 2.6 * 2000 * z, "eine 2,6-fache Verlangsamung bliebe sonst unbemerkt");
  assert.ok(lastFaktor() >= 1);
  assert.equal(dauerGrenze(1000), dauerGrenzeBei(1000, loadavg()[0], availableParallelism()));
});

await test("warteFrist: ohne Last nach der Frist abgelaufen (Hängen fällt auf)", async () => {
  const f = warteFrist(150);
  const t0 = performance.now();
  while (!f.abgelaufen()) await schlaf(2);
  const dt = performance.now() - t0;
  assert.ok(dt >= 140, `zu früh: ${dt} ms`);
  assert.ok(dt < 150 * 20 + 100, `zu spät: ${dt} ms`);
});

await test("warteFrist: blockierte Runden (Last, synchrone Arbeit) zählen je höchstens 10 ms", async () => {
  const f = warteFrist(100);
  // vier Runden, in denen der Prozess je 60 ms nicht zum Warten kommt: 240 ms Wand, gezählt höchstens 40 ms
  for (let i = 0; i < 4; i++) {
    const ende = performance.now() + 60;
    while (performance.now() < ende) rechnen(1000);
    assert.equal(f.abgelaufen(), false, `Runde ${i}: nach ${f.gezaehlt()} ms gezählt schon abgelaufen`);
  }
  assert.ok(f.gezaehlt() <= 40 + 1e-9, `gezählt ${f.gezaehlt()}`);
});

assert.ok(Number.isFinite(senke)); // die Arbeit wird benutzt (kein Wegoptimieren)
console.log(`\nAlle ${n} Zeit-Helfer-Tests bestanden.`);
