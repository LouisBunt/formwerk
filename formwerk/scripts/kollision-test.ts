// Kollisionsprüfung ganzer Szenen (1.1, analyse/kollision.ts, analyse/kollision-szene.ts, Befehl messen.kollisionen,
// Fern kollisionen.pruefen). Teil 1 rein (Netze aus Formeln, kein Kern): analytische Fälle (Abstand, Durchdringung,
// Berührung innerhalb der Toleranz, Enthalten, gekreuzte Balken, Ring), Umfang und Schalter, Leistung mit 350 Körpern,
// Mindestabstand monoton, schräg gekreuzte Balken, Urteil mit Kern-Werten und Rang der Kern-Bestätigung.
// Teil 2 mit Kern (WASM bzw. --kern=nativ): Bohrung mit Stift (Spiel 0,1), exakte Bestätigung, Szene mit Gruppen,
// Sperre und Ausgeblendeten, Befehl und Fern-Methode, schräge Balken und Pressung, Budget der Kern-Bestätigung neben
// Flächenkontakten, Hüllen nur im Umfang und aus dem Speicher. Alle Sollwerte aus den Maßen gerechnet.
//   node scripts/kollision-test.ts [--kern=nativ] [--nur-rein]
import assert from "node:assert/strict";
import { befundVon, breitphase, einordnen, flachOffen, kernRang, type KollisionsKoerper, type KollisionsOptionen, kollisionenPruefen, type RohBefund, schmalphase } from "../src/analyse/kollision.ts";
import type { Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import { drehung, EINS, verschiebung } from "../src/werkzeuge/mathe.ts";
import { zeitGrenze } from "./zeitbudget.ts";
import { hilfslinienFarbig, vorschauAuswahl } from "../src/app/hilfen.ts";
import { anzeigeNetzQuelleSetzen, huelleMelden } from "../src/app/infos.ts";
import { k, kernSetzen, laden, verlaufEintraege, zustand } from "../src/app/zustand.ts";
import { naechsteAnforderung, starten } from "../src/befehle/rahmen.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenKollisionAnmelden } from "../src/fern/methoden-kollision.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import { ausfuehren, type FernKontext, fehlerBild } from "../src/fern/verteiler.ts";
import { type Handle, KernFehler, type KernV2, type Primitiv } from "../src/kern2/protokoll.ts";
import { LEERE_AUSWAHL, leereSzene, mitObjekt, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { kollisionAnmelden } from "../src/werkzeuge/kollision.ts";
import { berichtText, EXAKT_MAX, KOLLISION_START, type KollisionsAuftrag, kollisionenSzene, zusammenfassung } from "../src/werkzeuge/kollision-szene.ts";

let n = 0;
const test = async (name: string, f: () => unknown) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (a: number | undefined, b: number, tol: number, text = "") => assert.ok(a !== undefined && Math.abs(a - b) <= tol, `${text} ist ${a}, soll ${b} ± ${tol}`);

// ── Netze aus Formeln ─────────────────────────────────────────────────────────────────────────────────────
// Quader [0,a]×[0,b]×[0,c], Dreiecke außen gegen den Uhrzeigersinn (Normale nach außen)
function quaderNetz(a: number, b: number, c: number) {
  const p = [0, 0, 0, a, 0, 0, a, b, 0, 0, b, 0, 0, 0, c, a, 0, c, a, b, c, 0, b, c];
  const f = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return { positionen: new Float32Array(p), indizes: new Uint32Array(f), toleranz: 0 };
}
// Zylinder um die Z-Achse (Mitte 0,0), Höhe h ab z = 0, n Segmente, Ecken auf dem Kreis (wie OpenCascade)
function zylinderNetz(r: number, h: number, seg = 72) {
  const p: number[] = [0, 0, 0, 0, 0, h];
  for (let i = 0; i < seg; i++) {
    const w = (2 * Math.PI * i) / seg;
    p.push(r * Math.cos(w), r * Math.sin(w), 0, r * Math.cos(w), r * Math.sin(w), h);
  }
  const f: number[] = [];
  for (let i = 0; i < seg; i++) {
    const a = 2 + 2 * i, b = 2 + 2 * ((i + 1) % seg);
    f.push(0, b, a, 1, a + 1, b + 1, a, b, b + 1, a, b + 1, a + 1);
  }
  return { positionen: new Float32Array(p), indizes: new Uint32Array(f), toleranz: r * (1 - Math.cos(Math.PI / seg)) };
}
const koerper = (id: string, netz: ReturnType<typeof quaderNetz>, verschoben: Vec3 = [0, 0, 0], mehr: Partial<KollisionsKoerper> = {}): KollisionsKoerper => ({ id, netz, matrix: verschiebung(verschoben) as Matrix4, ...mehr });
const O = (mehr: Partial<KollisionsOptionen> = {}): KollisionsOptionen => ({ mindestabstand: 0, toleranz: 0.01, ...mehr });
const W = quaderNetz(10, 10, 10);

const nurRein = process.argv.includes("--nur-rein");

// ── Teil 1: rein ──────────────────────────────────────────────────────────────────────────────────────────
await test("K1 zwei Würfel 0,3 auseinander: Nahstelle 0,3 ± 1e-3 mit Punktpaar auf den Gegenflächen", () => {
  const e = kollisionenPruefen([koerper("a", W), koerper("b", W, [10.3, 0, 0])], { art: "alle" }, O({ mindestabstand: 0.5 }));
  assert.equal(e.befunde.length, 1);
  const b = e.befunde[0];
  assert.equal(b.art, "nah");
  nahe(b.abstand, 0.3, 1e-3, "Abstand");
  nahe(b.von[0], 10, 1e-3, "von.x");
  nahe(b.nach[0], 10.3, 1e-3, "nach.x");
  // Mindestabstand 0,2: kein Befund
  assert.equal(kollisionenPruefen([koerper("a", W), koerper("b", W, [10.3, 0, 0])], { art: "alle" }, O({ mindestabstand: 0.2 })).befunde.length, 0);
});

await test("K2 Durchdringung 2 mm: Kollision, Volumen 2·10·10 = 200 mm³ (± 2 %), Tiefe 2", () => {
  const e = kollisionenPruefen([koerper("a", W), koerper("b", W, [8, 0, 0])], { art: "alle" }, O());
  assert.equal(e.befunde.length, 1);
  const b = e.befunde[0];
  assert.equal(b.art, "kollision");
  nahe(b.volumen, 200, 4, "Volumen");
  nahe(b.tiefe, 2, 0.05, "Tiefe");
  nahe(b.min?.[0], 8, 1e-3, "Bereich min.x");
  nahe(b.max?.[0], 10, 1e-3, "Bereich max.x");
  // Würfel versetzt in x, y und z um je 1: Überlappung 9·9·9
  const v = kollisionenPruefen([koerper("a", W), koerper("b", W, [1, 1, 1])], { art: "alle" }, O()).befunde[0];
  nahe(v.volumen, 729, 729 * 0.03, "Volumen versetzt");
});

await test("K3 Berührung innerhalb der Toleranz: Flächenkontakt und 0,01 Überlappung bei Toleranz 0,02 → keine Kollision; 0,05 → Kollision; mit Mindestabstand ist der Kontakt zu nah", () => {
  const kontakt = kollisionenPruefen([koerper("a", W), koerper("b", W, [10, 0, 0])], { art: "alle" }, O({ toleranz: 0.02 }));
  assert.equal(kontakt.befunde.length, 0, JSON.stringify(kontakt.befunde));
  assert.equal(kontakt.beruehrungen, 1);
  // Mindestabstand über der Toleranz (Spielprüfung): der Kontakt ist zu nah – Abstand 0 mitten auf der Berührfläche x = 10
  const spiel = kollisionenPruefen([koerper("a", W), koerper("b", W, [10, 0, 0])], { art: "alle" }, O({ toleranz: 0.02, mindestabstand: 0.5 }));
  assert.equal(spiel.beruehrungen, 0);
  assert.deepEqual(spiel.befunde.map((b) => [b.art, b.abstand, b.von, b.nach]), [["nah", 0, [10, 5, 5], [10, 5, 5]]]);
  const wenig = kollisionenPruefen([koerper("a", W), koerper("b", W, [9.99, 0, 0])], { art: "alle" }, O({ toleranz: 0.02 }));
  assert.equal(wenig.befunde.length, 0, JSON.stringify(wenig.befunde));
  assert.equal(wenig.beruehrungen, 1);
  const mehr = kollisionenPruefen([koerper("a", W), koerper("b", W, [9.95, 0, 0])], { art: "alle" }, O({ toleranz: 0.02 }));
  assert.equal(mehr.befunde.length, 1);
  assert.equal(mehr.befunde[0].art, "kollision");
  nahe(mehr.befunde[0].tiefe, 0.05, 2e-3, "Tiefe 0,05");
  nahe(mehr.befunde[0].volumen, 5, 0.1, "Volumen 0,05·10·10");
  // Toleranz 0: auch der Flächenkontakt ist eine Berührung (keine Kollision, kein Volumen)
  assert.equal(kollisionenPruefen([koerper("a", W), koerper("b", W, [10, 0, 0])], { art: "alle" }, O({ toleranz: 0 })).befunde.length, 0);
});

await test("K4 enthalten und gekreuzt: kleiner Würfel im großen (ohne Dreiecksschnitt), zwei gekreuzte Balken (keine Ecke im anderen)", () => {
  const e = kollisionenPruefen([koerper("gross", quaderNetz(30, 30, 30)), koerper("klein", quaderNetz(4, 4, 4), [10, 10, 10])], { art: "alle" }, O());
  assert.equal(e.befunde.length, 1);
  nahe(e.befunde[0].volumen, 64, 64 * 0.02, "Volumen enthalten");
  nahe(e.befunde[0].tiefe, 4, 4 / 16, "Tiefe enthalten (auf eine Rasterzelle)");
  const x = kollisionenPruefen([koerper("x", quaderNetz(50, 10, 10), [-25, -5, 0]), koerper("y", quaderNetz(10, 50, 10), [-5, -25, 0])], { art: "alle" }, O());
  assert.equal(x.befunde.length, 1);
  nahe(x.befunde[0].volumen, 1000, 20, "Volumen gekreuzt");
  nahe(x.befunde[0].tiefe, 10, 10 / 16, "Tiefe gekreuzt (auf eine Rasterzelle)");
});

await test("K5 Stift im Loch als Netz: Ring mit Übermaß 0,05 wird gefunden (Tiefe aus Eckpunkten), Spiel 0,1 ist zu nah", () => {
  // Hülse: Außen r 8, innen r 5 (als zwei Zylinder: Rohr aus Innen- und Außenmantel) – Stift r 5,05 bzw. 4,9
  const rohr = rohrNetz(8, 5, 10);
  const enge = kollisionenPruefen([koerper("rohr", rohr), koerper("stift", zylinderNetz(5.05, 14), [0, 0, -2])], { art: "alle" }, O({ toleranz: 0.02 }));
  assert.equal(enge.befunde.length, 1, JSON.stringify(enge));
  assert.equal(enge.befunde[0].art, "kollision");
  nahe(enge.befunde[0].tiefe, 0.05, 0.01, "Übermaß");
  // Ring-Volumen π(5,05² − 5²)·10 ≈ 15,8 mm³ – grob (Raster über dem Quader), also nur die Größenordnung
  nahe(enge.befunde[0].volumen, Math.PI * (5.05 ** 2 - 25) * 10, 8, "Ring-Volumen grob");
  const spiel = kollisionenPruefen([koerper("rohr", rohr), koerper("stift", zylinderNetz(4.9, 14), [0, 0, -2])], { art: "alle" }, O({ mindestabstand: 0.2 }));
  assert.equal(spiel.befunde.length, 1);
  assert.equal(spiel.befunde[0].art, "nah");
  nahe(spiel.befunde[0].abstand, 0.1, 2 * zylinderNetz(5, 1).toleranz + 1e-3, "Spiel");
});

// Rohr (außen R, innen r, Höhe h) als ein geschlossenes Netz
function rohrNetz(R: number, r: number, h: number, seg = 72) {
  const p: number[] = [];
  for (let i = 0; i < seg; i++) {
    const w = (2 * Math.PI * i) / seg, c = Math.cos(w), s = Math.sin(w);
    p.push(R * c, R * s, 0, R * c, R * s, h, r * c, r * s, 0, r * c, r * s, h);
  }
  const f: number[] = [];
  for (let i = 0; i < seg; i++) {
    const a = 4 * i, b = 4 * ((i + 1) % seg);
    f.push(a, b, b + 1, a, b + 1, a + 1); // außen
    f.push(a + 2, b + 3, b + 2, a + 2, a + 3, b + 3); // innen (Normale zur Achse)
    f.push(a, a + 2, b + 2, a, b + 2, b); // unten
    f.push(a + 1, b + 1, b + 3, a + 1, b + 3, a + 3); // oben
  }
  return { positionen: new Float32Array(p), indizes: new Uint32Array(f), toleranz: R * (1 - Math.cos(Math.PI / seg)) };
}

await test("K6 Umfang und Schalter: A gegen B, Liste untereinander, Gruppen und Gesperrte auslassen", () => {
  // Reihe aus vier Würfeln, je 1 mm überlappend: Paare (0,1), (1,2), (2,3)
  const reihe = [0, 1, 2, 3].map((i) => koerper(`w${i}`, W, [9 * i, 0, 0], { ...(i < 2 && { gruppe: "g" }), ...(i >= 2 && { gesperrt: true }) }));
  assert.equal(kollisionenPruefen(reihe, { art: "alle" }, O()).befunde.length, 3);
  assert.deepEqual(kollisionenPruefen(reihe, { art: "gegen", a: ["w1"], b: ["w0", "w2", "w3"] }, O()).befunde.map((b) => [b.a, b.b].sort().join("-")).sort(), ["w0-w1", "w1-w2"]);
  assert.deepEqual(kollisionenPruefen(reihe, { art: "liste", ids: ["w0", "w1", "w3"] }, O()).befunde.map((b) => `${b.a}-${b.b}`), ["w0-w1"]);
  const e = kollisionenPruefen(reihe, { art: "alle" }, O({ gruppenAuslassen: true, gesperrteAuslassen: true }));
  assert.deepEqual(e.befunde.map((b) => `${b.a}-${b.b}`), ["w1-w2"]);
  assert.deepEqual(e.ausgelassen, { gruppe: 1, gesperrt: 1 });
  // Breitphase: Abstand 0,6 bei Rand 0,5 fällt weg, bei Rand 0,7 bleibt er
  const boxen = [{ id: "a", min: [0, 0, 0] as Vec3, max: [1, 1, 1] as Vec3 }, { id: "b", min: [1.6, 0, 0] as Vec3, max: [2, 1, 1] as Vec3 }];
  assert.equal(breitphase(boxen, { art: "alle" }, 0.5).paare.length, 0);
  assert.equal(breitphase(boxen, { art: "alle" }, 0.7).paare.length, 1);
});

await test("K7 Abbruch und Fortschritt: abgebrochen() beendet die Schmalphase mit KollisionAbgebrochen", () => {
  const viele = Array.from({ length: 40 }, (_, i) => koerper(`w${i}`, W, [9 * i, 0, 0]));
  const paare = viele.slice(1).map((k, i) => [viele[i].id, k.id] as const);
  let z = 0;
  assert.throws(() => schmalphase(viele, paare, O(), { abgebrochen: () => ++z > 5 }), (e: Error) => e.name === "KollisionAbgebrochen");
});

// Synthetische Szene: 350 Körper im Raster 25 × 14 (Teilung 10,2 – Lücke 0,2 zwischen Kugeln Ø10), abwechselnd Kugeln
// (6400 Dreiecke) und Zylinder; jede vierte Spalte rückt 0,6 nach links (Durchdringung) – alles gegen alles mit
// Mindestabstand 0,5: über tausend nahe Paare, rund 3 Mio. Dreiecke
function kugelNetz(r: number, n: number) {
  const p: number[] = [], f: number[] = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j < 2 * n; j++) {
    const t = (Math.PI * i) / n, u = (Math.PI * j) / n;
    p.push(r * Math.sin(t) * Math.cos(u), r * Math.sin(t) * Math.sin(u), r * Math.cos(t));
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < 2 * n; j++) {
    const a = i * 2 * n + j, b = i * 2 * n + ((j + 1) % (2 * n)), c = a + 2 * n, d = b + 2 * n;
    f.push(a, c, b, b, c, d);
  }
  return { positionen: new Float32Array(p), indizes: new Uint32Array(f), toleranz: r * (1 - Math.cos(Math.PI / n)) };
}
function synthetisch(anzahl = 350) {
  const kugel = kugelNetz(5, 40), zyl = zylinderNetz(5, 10, 400);
  return Array.from({ length: anzahl }, (_, i) => {
    const x = i % 25, y = Math.floor(i / 25);
    const zylinder = (x + y) % 2 === 1;
    return koerper(`k${i}`, zylinder ? zyl : kugel, [x * 10.2 - (x % 4 === 0 ? 0.6 : 0), y * 10.2, zylinder ? -5 : 0]);
  });
}

await test("K8 Leistung: 350 Körper alles gegen alles < 10 s (Grenze großzügig unter Last)", () => {
  const sz = synthetisch();
  const t0 = performance.now();
  const e = kollisionenPruefen(sz, { art: "alle" }, O({ mindestabstand: 0.5 }));
  const ms = performance.now() - t0;
  console.log(`  350 Körper: ${e.paare} Paare nach der Breitphase, ${e.befunde.filter((b) => b.art === "kollision").length} Kollisionen, ${e.befunde.filter((b) => b.art === "nah").length} zu nah, ${e.dreiecke} Dreiecke, ${ms.toFixed(0)} ms`);
  assert.equal(e.koerper, 350);
  assert.ok(e.paare > 1000, `${e.paare} Paare`);
  // Spalten x ≡ 0 (mod 4) rücken 0,6 nach links: je Zeile 6 Spalten (4, 8 … 24) mit linkem Nachbarn → 6 · 14 = 84 Kollisionen
  assert.equal(e.befunde.filter((b) => b.art === "kollision").length, 84);
  assert.ok(ms < zeitGrenze(10_000), `${ms.toFixed(0)} ms ≥ 10 s`);
});

// Monoton im Abstand (Prüfer-Fund 4): mit Mindestabstand über der Toleranz wird näher nie „besser“
await test("K17 Mindestabstand 0,5 bei Toleranz 0,01: Spalt 0,3 … 0,009, Kontakt und 0,005 Überlappung zu nah, 0,05 Kollision; ohne Mindestabstand Berührungen", () => {
  const urteil = (spalt: number, mindestabstand: number) => {
    const e = kollisionenPruefen([koerper("a", W), koerper("b", W, [10 + spalt, 0, 0])], { art: "alle" }, O({ mindestabstand }));
    return e.befunde.length ? `${e.befunde[0].art} ${Math.round(e.befunde[0].abstand * 1e4) / 1e4}` : e.beruehrungen ? "Berührung" : "–";
  };
  const spalte = [0.3, 0.05, 0.011, 0.009, 0, -0.005, -0.05];
  assert.deepEqual(spalte.map((g) => urteil(g, 0.5)), ["nah 0.3", "nah 0.05", "nah 0.011", "nah 0.009", "nah 0", "nah 0", "kollision 0"]);
  assert.deepEqual(spalte.map((g) => urteil(g, 0)), ["–", "–", "–", "Berührung", "Berührung", "Berührung", "kollision 0"]);
  // mit Kern-Werten genauso: Abstand 0 bzw. dünner Kern-Schnitt 0,005 · 10 · 10 (2V/S = 0,005) → zu nah bzw. Berührung
  const roh: RohBefund = { a: "a", b: "b", durchdringung: true, abstand: 0, von: [10, 0, 0], nach: [10, 10, 10], tiefe: 0.005, volumen: 0.5, netzFehler: 0 };
  const duenn = { volumen: 0.5, flaeche: 2 * (0.05 + 0.05 + 100) };
  assert.equal(einordnen(roh, { mindestabstand: 0.5, toleranz: 0.01 }, duenn), "nah");
  assert.equal(einordnen(roh, { mindestabstand: 0, toleranz: 0.01 }, duenn), "beruehrung");
  assert.equal(einordnen({ ...roh, durchdringung: false, tiefe: undefined }, { mindestabstand: 0.5, toleranz: 0.01 }, { abstand: 0 }), "nah");
  assert.equal(befundVon(roh, "nah", duenn).abstand, 0);
});

// Schräg gekreuzte Balken (Prüfer-Fund 1): der gemeinsame Quader ist L·cos w lang, die Überlappung eine kleine Raute
const drehZ = (w: number, t: Vec3): Matrix4 => {
  const m = drehung([0, 0, 1], w);
  return [...m.slice(0, 12), t[0], t[1], t[2], 1] as Matrix4;
};
// Balken L × b × b mittig um den Ursprung, um w Grad um z gedreht
const balken = (id: string, L: number, b: number, w: number): KollisionsKoerper => {
  const c = Math.cos((w * Math.PI) / 180), s = Math.sin((w * Math.PI) / 180);
  return { id, netz: quaderNetz(L, b, b), matrix: drehZ(w, [(c * -L) / 2 - (s * -b) / 2, (s * -L) / 2 + (c * -b) / 2, 0]) };
};
await test("K18 schräg gekreuzte Balken (Netz): Raute b²/sin w × b, Tiefe b, Bereich um die Raute – auch bei L = 400", () => {
  for (const L of [50, 400]) for (const b of [0.5, 2, 5]) for (const w of [30, 45, 60]) {
    const was = `L ${L}, b ${b}, ${w}°`;
    const e = kollisionenPruefen([balken("a", L, b, 0), balken("b", L, b, w)], { art: "alle" }, O());
    assert.equal(e.befunde.length, 1, `${was}: ${JSON.stringify(e)}`);
    const f = e.befunde[0], s = Math.sin((w * Math.PI) / 180), c = Math.cos((w * Math.PI) / 180);
    assert.equal(f.art, "kollision", was);
    nahe(f.tiefe, b, 0.02 * b, `Tiefe ${was}`);
    nahe(f.volumen, b ** 3 / s, (0.02 * b ** 3) / s, `Volumen ${was}`);
    // Raute: x bis ±(1 + cos w)·b / (2 sin w), y ±b/2, z 0 … b – x auf eine feine Rasterzelle genau
    const xr = ((1 + c) * b) / (2 * s);
    nahe(f.min?.[0], -xr, 0.2 * xr, `Bereich min.x ${was}`);
    nahe(f.max?.[0], xr, 0.2 * xr, `Bereich max.x ${was}`);
    for (const [k, lo, hi] of [[1, -b / 2, b / 2], [2, 0, b]] as const) nahe(f.min?.[k], lo, 1e-5, `min ${k} ${was}`), nahe(f.max?.[k], hi, 1e-5, `max ${k} ${was}`);
  }
});

await test("K19 Urteil mit Kern-Werten: Durchdringung ohne Netz-Tiefe ist mit Kern-Schnitt eine Kollision (Dicke 2V/S), Pressung unter der Toleranz bleibt Berührung; Rang der Kern-Bestätigung", () => {
  const roh = (mehr: Partial<RohBefund> = {}): RohBefund => ({ a: "a", b: "b", durchdringung: true, abstand: 0, von: [0, 0, 0], nach: [0, 0, 0], tiefe: 0, volumen: 0, netzFehler: 0, ...mehr });
  const o = { mindestabstand: 0, toleranz: 0.01 };
  // Balken 2 × 2 unter 45°: Raute mit Seite 2/sin 45° – V = 8/sin 45°, S = 2·4/sin 45° + 4·2·2/sin 45° → 2V/S = 2/3
  const s45 = Math.SQRT1_2;
  const balkenSchnitt = { volumen: 8 / s45, flaeche: 24 / s45, min: [-1 / s45 - 1, -1, 0] as Vec3, max: [1 / s45 + 1, 1, 2] as Vec3 };
  assert.equal(einordnen(roh(), o, balkenSchnitt), "kollision");
  const b = befundVon(roh(), "kollision", balkenSchnitt);
  nahe(b.tiefe, 2 / 3, 1e-9, "Dicke 2V/S");
  nahe(b.volumen, 8 / s45, 1e-9, "Volumen aus dem Kern");
  assert.deepEqual([b.min, b.max], [balkenSchnitt.min, balkenSchnitt.max], "Bereich = Hülle des Kern-Schnitts");
  // ohne Netz-Tiefe: tiefste Stelle mitten im Schnitt, quer durch seine dünnste Richtung (y, Länge 2/3)
  assert.deepEqual([b.von, b.nach].map((p) => p.map((x) => Math.round(x * 1e9) / 1e9)), [[0, -1 / 3, 1].map((x) => Math.round(x * 1e9) / 1e9), [0, 1 / 3, 1].map((x) => Math.round(x * 1e9) / 1e9)]);
  // die Netz-Tiefe gilt, wo sie größer ist (Raute b = 2 aus dem Netz: Tiefe 2)
  nahe(befundVon(roh({ tiefe: 2 }), "kollision", balkenSchnitt).tiefe, 2, 1e-12, "Netz-Tiefe");
  // Ring: Stift Ø 10 + 2δ in Bohrung Ø 10, Höhe 10 – V = π(2R + δ)δh, S = 2π(2R + δ)(h + δ), 2V/S = δh/(h + δ)
  const ring = (d: number) => ({ volumen: Math.PI * (10 + d) * d * 10, flaeche: 2 * Math.PI * (10 + d) * (10 + d) });
  // δ = 0,008 < Toleranz: Berührung, auch wenn das Netz die Pressung um fast seinen Fehler überschätzt; ohne Toleranz Kollision
  assert.equal(einordnen(roh({ tiefe: 0.017, netzFehler: 0.01 }), o, ring(0.008)), "beruehrung");
  assert.equal(einordnen(roh({ tiefe: 0.017, netzFehler: 0.01 }), { ...o, toleranz: 0 }, ring(0.008)), "kollision");
  // δ = 0,05: Kollision allein aus dem Kern-Schnitt (das Netz fand keine Tiefe)
  assert.equal(einordnen(roh(), o, ring(0.05)), "kollision");
  // Rang: was kann der Kern am Urteil ändern?
  const spiel = { mindestabstand: 0.5, toleranz: 0.01 };
  assert.equal(kernRang(roh({ flach: true }), o), null, "Flächenkontakt, Berührungen zählen nicht");
  assert.equal(kernRang(roh({ flach: true }), spiel), 2, "Flächenkontakt als zu nah: zuletzt");
  assert.equal(kernRang(roh(), o), 0, "Durchdringung ohne sichere Tiefe");
  assert.equal(kernRang(roh({ tiefe: 2 }), o), 1, "sichere Kollision");
  assert.equal(kernRang(roh({ durchdringung: false, abstand: 0.3 }), spiel), 1, "sicher zu nah");
  assert.equal(kernRang(roh({ durchdringung: false, abstand: 0.2003, netzFehler: 0.01 }), { mindestabstand: 0.2, toleranz: 0.01 }), 0, "knapp über dem Mindestabstand");
  assert.equal(kernRang(roh({ durchdringung: false, abstand: 0.001, netzFehler: 0.002 }), o), null, "sichere Berührung");
  assert.equal(kernRang(roh({ durchdringung: false, abstand: 0.001, netzFehler: 0.02 }), o), 0, "verdeckte Überlappung dicker als die Toleranz möglich");
});

await test("K24 Reviews 1.1: Netz aus zwei getrennten Stücken, eins ganz im anderen Körper; gespiegelte Platzierung; Flächenkontakt weit vom Ursprung", () => {
  // Zwei Würfel 2 mm als EIN Netz: einer mitten im großen Würfel, einer 100 mm daneben – keine Flächen schneiden sich,
  // die Hülle des Doppels ragt weit aus dem großen heraus
  const klein = quaderNetz(2, 2, 2);
  const doppel = { positionen: new Float32Array([...Array.from(klein.positionen, (v) => v + 4), ...Array.from(klein.positionen, (v, i) => v + (i % 3 === 0 ? 100 : 4))]), indizes: new Uint32Array([...klein.indizes, ...Array.from(klein.indizes, (i) => i + 8)]), toleranz: 0 };
  for (const [a, b] of [["doppel", "gross"], ["gross", "doppel"]] as const) {
    const netz = { doppel, gross: W };
    const e = kollisionenPruefen([koerper(a, netz[a]), koerper(b, netz[b])], { art: "alle" }, O());
    assert.equal(e.befunde.length, 1, `${a} zuerst`);
    assert.equal(e.befunde[0].art, "kollision");
  }
  // beide Stücke draußen: nichts
  const draussen = { ...doppel, positionen: Float32Array.from(doppel.positionen, (v, i) => (i % 3 === 0 ? v + 50 : v)) };
  assert.equal(kollisionenPruefen([koerper("doppel", draussen), koerper("gross", W)], { art: "alle" }, O()).befunde.length, 0);
  // Gespiegelte Platzierung (x → −x, dann 2 mm in den anderen geschoben): Windung dreht mit, Volumen 2·10·10
  const gespiegelt: KollisionsKoerper = { id: "s", netz: W, matrix: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, 0, 1] as Matrix4 };
  const sp = kollisionenPruefen([koerper("a", W), gespiegelt], { art: "alle" }, O());
  assert.equal(sp.befunde[0]?.art, "kollision");
  nahe(sp.befunde[0].volumen, 200, 4, "Volumen gespiegelt");
  // 1 km vom Ursprung, 0,25 mm ineinander: das Float32-Netz hält das für einen Flächenkontakt, sagt aber, dass es das
  // nicht sicher weiß – dann schneidet der Kern (Rang 0) und sein Volumen macht die Kollision
  const fern = schmalphase([koerper("a", W, [1_000_000, 0, 0]), koerper("b", W, [1_000_009.75, 0, 0])], [["a", "b"]], O()).roh[0];
  assert.equal(fern.flach, true);
  assert.ok((fern.flachUnsicher ?? 0) > 0.1, `Dicke ${fern.flachUnsicher}`);
  const o = { mindestabstand: 0, toleranz: 0.01 };
  assert.equal(flachOffen(fern, o), true);
  assert.equal(kernRang(fern, o), 0);
  assert.equal(einordnen(fern, o, { volumen: 25, flaeche: 210, min: [1_000_009.75, 0, 0], max: [1_000_010, 10, 10] }), "kollision");
  assert.equal(einordnen(fern, o, { volumen: 0, abstand: 0 }), "beruehrung");
  // nahe am Ursprung bleibt der Kontakt sicher flach (kein Kern-Aufruf)
  const nah = schmalphase([koerper("a", W), koerper("b", W, [10, 0, 0])], [["a", "b"]], O()).roh[0];
  assert.equal(nah.flach, true);
  assert.equal(nah.flachUnsicher, undefined);
  assert.equal(kernRang(nah, o), null);
  // Zusammenfassung nennt knappe Paare ohne Kern-Bestätigung
  const bericht = { befunde: [], beruehrungen: 0, koerper: 3, paare: 2, ausgelassen: { gruppe: 0, gesperrt: 0 }, dreiecke: 0, exakt: 200, netzOnly: 0, unsicher: 3, dauerMs: 0, auftrag: KOLLISION_START, umfang: { art: "alle" } } as unknown as Parameters<typeof zusammenfassung>[0];
  assert.match(zusammenfassung(bericht), /3 knappe Paare ohne Kern-Bestätigung/);
});

if (nurRein) {
  console.log(`\n${n} Tests grün (nur rein)`);
  process.exit(0);
}

// ── Teil 2: mit Kern ──────────────────────────────────────────────────────────────────────────────────────
const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const kern = await kernLaden();
kernSetzen(kern);
katalogAnmelden();
grundwerkzeugeAnmelden();
kollisionAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
methodenKollisionAnmelden();

// Über k() (gezählte Anfragen): das Kern-Aufräumen (zustand.ts aufraeumenPlanen) wartet dann, bis die Antwort da ist –
// direkt am Kern konnte es ein frisches Handle wegräumen, bevor die Szene es kannte (unter Last: „Shape-Handle unbekannt“)
const prim = async (def: Primitiv) => (await k().anfrage("primitiv", { def })).koerper;
const quader = (ecke: Vec3, g: Vec3) => prim({ art: "quader", ecke, groesse: g });
const zylinder = (basis: Vec3, r: number, h: number) => prim({ art: "zylinder", basis, achse: [0, 0, 1], radius: r, hoehe: h });
const ab = async (ziel: Handle, werkzeug: Handle) => (await k().anfrage("boolean", { art: "abziehen", ziel, werkzeuge: [werkzeug] })).koerper;
const obj = (id: string, handle: Handle, mehr: Partial<SzObjekt> = {}): SzObjekt => ({ id, name: id, art: "koerper", handle, platzierung: [...EINS], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...mehr }) as SzObjekt;
const szeneMit = (...o: SzObjekt[]) => o.reduce((s, x) => mitObjekt(s, x), leereSzene());
const AUFTRAG = (mehr: Partial<KollisionsAuftrag> = {}): KollisionsAuftrag => ({ ...KOLLISION_START, umfang: { art: "alle" }, ...mehr });
// Ab K20: Teile über k() bauen (zählt als offene Anfrage) und die Szene laden – das Kern-Aufräumen nach Befehlen
// (zustand.ts aufraeumenPlanen) behält nur, was Szene oder Verlauf kennt, und gibt sonst frisch Gebautes mitten im
// Test frei
const quaderK = async (ecke: Vec3, g: Vec3) => (await k().anfrage("primitiv", { def: { art: "quader", ecke, groesse: g } })).koerper;
const zylinderK = async (basis: Vec3, r: number, h: number) => (await k().anfrage("primitiv", { def: { art: "zylinder", basis, achse: [0, 0, 1], radius: r, hoehe: h } })).koerper;
const lebend = (s: Szene) => (laden({ szene: s, auswahl: LEERE_AUSWAHL }), s);
const kontext = (): FernKontext => ({ methode: "test", signal: new AbortController().signal, client: { id: 1, name: "formwerk-mcp/claude-code", cwd: null }, zeitlimitMs: 0 });
const rufen = async (m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext())) as Record<string, any>;

// Block 30 × 30 × 10 mit Bohrung Ø 10,2 (Achse x = y = 15), Stift Ø 10 bzw. Ø 10,4 durch
const block = await ab(await quader([0, 0, 0], [30, 30, 10]), await zylinder([15, 15, -1], 5.1, 12));
const stiftSpiel = await zylinder([15, 15, -5], 5, 20);
const stiftEng = await zylinder([15, 15, -5], 5.2, 20);

await test(`K9 Bohrung mit Stift, Spiel 0,1 (${kernArt}): exakt 0,1 ± 1e-6, Netz 0,1 ± 2 Sehnen; Mindestabstand 0,05 → nichts`, async () => {
  const s = szeneMit(obj("block", block), obj("stift", stiftSpiel));
  const r = await kollisionenSzene(s, AUFTRAG({ mindestabstand: 0.2 }));
  assert.equal(r.befunde.length, 1, JSON.stringify(r.befunde));
  const b = r.befunde[0];
  assert.equal(b.art, "nah");
  assert.equal(b.exakt, true);
  nahe(b.abstand, 0.1, 1e-6, "Spiel exakt");
  nahe(Math.hypot(b.von[0] - 15, b.von[1] - 15), 5.1, 1e-5, "Punkt auf der Bohrung");
  nahe(Math.hypot(b.nach[0] - 15, b.nach[1] - 15), 5, 1e-5, "Punkt auf dem Stift");
  const netz = await kollisionenSzene(s, AUFTRAG({ mindestabstand: 0.2, exakt: false }));
  assert.equal(netz.befunde.length, 1);
  assert.equal(netz.befunde[0].exakt, undefined);
  nahe(netz.befunde[0].abstand, 0.1, netz.befunde[0].netzFehler + 1e-6, "Spiel im Netz");
  assert.equal((await kollisionenSzene(s, AUFTRAG({ mindestabstand: 0.05 }))).befunde.length, 0);
  assert.equal((await kollisionenSzene(s, AUFTRAG())).befunde.length, 0, "ohne Mindestabstand: keine Kollision");
});

await test(`K10 Stift Ø 10,4 in Bohrung Ø 10,2 (${kernArt}): Kollision, Volumen π(5,2² − 5,1²)·10 exakt, Tiefe ≈ 0,1`, async () => {
  const r = await kollisionenSzene(szeneMit(obj("block", block), obj("stift", stiftEng)), AUFTRAG());
  assert.equal(r.befunde.length, 1);
  const b = r.befunde[0];
  assert.equal(b.art, "kollision");
  assert.equal(b.exakt, true);
  nahe(b.volumen, Math.PI * (5.2 ** 2 - 5.1 ** 2) * 10, 1e-3, "Ring-Volumen");
  nahe(b.tiefe, 0.1, 0.03, "Tiefe");
});

await test(`K11 Würfel (${kernArt}): Flächenkontakt = Berührung (mit Mindestabstand zu nah, Abstand 0 exakt), 0,3 daneben exakt, 2 mm hinein Volumen 200; Platzierung statt Geometrie`, async () => {
  const w = await quader([0, 0, 0], [10, 10, 10]);
  const nachbar = await quader([10, 0, 0], [10, 10, 10]);
  const kontakt = await kollisionenSzene(szeneMit(obj("a", w), obj("b", nachbar)), AUFTRAG({ toleranz: 0 }));
  assert.equal(kontakt.befunde.length, 0, JSON.stringify(kontakt.befunde));
  assert.equal(kontakt.beruehrungen, 1);
  assert.equal(kontakt.exakt, 0, "Fläche an Fläche ohne Befund: der Kern ändert nichts, er rechnet nicht");
  // Spielprüfung: Mindestabstand 0,5 über der Toleranz – der Kontakt ist zu nah, Abstand 0 an der Berührfläche x = 10
  const spiel = await kollisionenSzene(szeneMit(obj("a", w), obj("b", nachbar)), AUFTRAG({ mindestabstand: 0.5, toleranz: 0 }));
  assert.equal(spiel.befunde.length, 1, JSON.stringify(spiel.befunde));
  assert.equal(spiel.befunde[0].art, "nah");
  assert.equal(spiel.befunde[0].exakt, true);
  nahe(spiel.befunde[0].abstand, 0, 1e-9, "Abstand exakt 0");
  nahe(spiel.befunde[0].von[0], 10, 1e-9, "Berührstelle x = 10");
  // derselbe Würfel, verschoben über die Platzierung (eingebackene Kopie im Kern)
  const nah = await kollisionenSzene(szeneMit(obj("a", w), obj("b", w, { platzierung: verschiebung([10.3, 0, 0]) as number[] } as Partial<SzObjekt>)), AUFTRAG({ mindestabstand: 0.5 }));
  assert.equal(nah.befunde.length, 1);
  nahe(nah.befunde[0].abstand, 0.3, 1e-6, "Abstand exakt");
  nahe(nah.befunde[0].von[0], 10, 1e-6, "von.x");
  nahe(nah.befunde[0].nach[0], 10.3, 1e-6, "nach.x");
  const hinein = await kollisionenSzene(szeneMit(obj("a", w), obj("b", w, { platzierung: verschiebung([8, 0, 0]) as number[] } as Partial<SzObjekt>)), AUFTRAG());
  assert.equal(hinein.befunde[0]?.art, "kollision");
  nahe(hinein.befunde[0].volumen, 200, 1e-6, "Volumen exakt");
});

await test(`K12 Szene (${kernArt}): Ausgeblendete, Gruppen, Gesperrte, Netzkörper und Umfang`, async () => {
  const w = await quader([0, 0, 0], [10, 10, 10]);
  const reihe = [0, 1, 2, 3].map((i) => obj(`w${i}`, w, { platzierung: verschiebung([9 * i, 0, 0]) as number[], ...(i < 2 && { gruppe: "g" }), ...(i >= 2 && { gesperrt: true }) } as Partial<SzObjekt>));
  const s = szeneMit(...reihe);
  assert.equal((await kollisionenSzene(s, AUFTRAG({ gesperrteAuslassen: false }))).befunde.length, 3);
  const aus = await kollisionenSzene(s, AUFTRAG({ gruppenAuslassen: true }));
  assert.deepEqual(aus.befunde.map((b) => `${b.a}-${b.b}`), ["w1-w2"]);
  assert.deepEqual(aus.ausgelassen, { gruppe: 1, gesperrt: 1 });
  const versteckt = szeneMit(...reihe.map((o, i) => (i === 1 ? ({ ...o, sichtbar: false } as SzObjekt) : o)));
  assert.equal((await kollisionenSzene(versteckt, AUFTRAG({ gesperrteAuslassen: false }))).befunde.length, 1, "nur w2-w3");
  assert.equal((await kollisionenSzene(versteckt, AUFTRAG({ gesperrteAuslassen: false, ausgeblendete: true }))).befunde.length, 3);
  // Netzkörper (Würfel aus Formeln) gegen Körper: nur Netz, nicht exakt
  const netzObj = { id: "netz", name: "Netz", art: "netz", netz: { positionen: W.positionen, indizes: W.indizes }, platzierung: verschiebung([-9, 0, 0]) as number[], sichtbar: true, gesperrt: false, druckbar: true } as unknown as SzObjekt;
  const mitNetz = await kollisionenSzene(mitObjekt(s, netzObj), AUFTRAG({ umfang: { art: "gegen", a: ["netz"], b: ["w0", "w1", "w2", "w3"] } }));
  assert.equal(mitNetz.befunde.length, 1);
  assert.equal(mitNetz.befunde[0].exakt, undefined);
  assert.equal(mitNetz.netzOnly, 1);
  nahe(mitNetz.befunde[0].volumen, 100, 2, "Netz-Volumen 1·10·10");
  // Text-Bericht
  const t = berichtText(aus);
  assert.match(t, /Kollision „w1“ – „w2“: Volumen 100 mm³/);
  assert.match(t, /1 Kollision · 4 Teile/);
});

await test(`K13 Fern kollisionen.pruefen (${kernArt}): a/b/rest, kurz, text, max, Params-Fehler`, async () => {
  const w = await quader([0, 0, 0], [10, 10, 10]);
  laden({ szene: szeneMit(...[0, 1, 2].map((i) => obj(`w${i}`, w, { name: `Würfel ${i}`, platzierung: verschiebung([9.7 * i, 0, 0]) as number[] } as Partial<SzObjekt>))), auswahl: LEERE_AUSWAHL });
  const alle = await rufen("kollisionen.pruefen", { detail: "kurz", text: true });
  assert.equal(alle.kollisionen, 2);
  assert.equal(alle.nah, 0);
  assert.equal(alle.befunde[0].art, "kollision");
  assert.equal(alle.befunde[0].volumen, 30);
  assert.equal(alle.befunde[0].exakt, true);
  assert.match(alle.text, /2 Kollisionen · 3 Teile/);
  const ab1 = await rufen("kollisionen.pruefen", { a: ["Würfel 0"], b: "rest" });
  assert.deepEqual(ab1.befunde.map((b: { a: string; b: string }) => [b.a, b.b]), [["w0", "w1"]]);
  const liste = await rufen("kollisionen.pruefen", { a: ["w0", "w2"] });
  assert.equal(liste.befunde.length, 0, "w0 und w2 berühren sich nicht");
  const eins = await rufen("kollisionen.pruefen", { max: 1 });
  assert.equal(eins.befunde.length, 1);
  assert.equal(eins.weitere, 1);
  // Prüfer-Fund 5: der Text folgt max (sonst verdrängt er über den MCP die strukturierten Befunde)
  const einsText = await rufen("kollisionen.pruefen", { max: 1, text: true });
  assert.match(einsText.text, /^1\. Kollision /m);
  assert.doesNotMatch(einsText.text, /^2\. /m);
  assert.match(einsText.text, /^… 1 weitere$/m);
  // Schluss-Review 1.1: Blättern mit ab – Liste und Text zeigen dieselben Befunde, weitere zählt, was danach kommt
  const zwei = await rufen("kollisionen.pruefen", { max: 1, ab: 1, text: true });
  assert.equal(zwei.befunde.length, 1);
  assert.equal(zwei.ab, 1);
  assert.equal(zwei.weitere, undefined);
  assert.notDeepEqual([zwei.befunde[0].a, zwei.befunde[0].b], [eins.befunde[0].a, eins.befunde[0].b]);
  assert.match(zwei.text, /^2\. Kollision /m);
  assert.doesNotMatch(zwei.text, /^1\. /m);
  assert.doesNotMatch(zwei.text, /weitere/);
  const leer = await rufen("kollisionen.pruefen", { ab: 5 });
  assert.equal(leer.befunde.length, 0);
  assert.equal(leer.kollisionen, 2);
  // Prüfer-Fund 6: ein einzelnes a prüft wie die Oberfläche gegen den Rest (Würfel 1 steckt in 0 und in 2)
  const mitte = await rufen("kollisionen.pruefen", { a: ["Würfel 1"] });
  assert.equal(mitte.kollisionen, 2, JSON.stringify(mitte));
  assert.equal(mitte.koerper, 3);
  // Prüfer-Fund 7: der Kopf zählt, was geprüft wurde – ohne Ausgeblendete und Nicht-Körper
  laden({ szene: mitObjekt(mitObjekt(zustand.peek().szene, obj("v", w, { name: "Versteckt", sichtbar: false, platzierung: verschiebung([50, 0, 0]) as number[] } as Partial<SzObjekt>)), { id: "k1", name: "Kurve", art: "kurve", handle: w, platzierung: [...EINS], sichtbar: true, gesperrt: false } as unknown as SzObjekt), auswahl: LEERE_AUSWAHL });
  const rest = await rufen("kollisionen.pruefen", { a: ["Würfel 0"], b: "rest", text: true });
  assert.match(rest.text, /^Umfang: 1 gegen 2 Teile · /m, rest.text);
  assert.equal(rest.koerper, 3);
  for (const [p, wort] of [[{ b: ["w0"] }, "b gilt nur mit a"], [{ mindestabstand: -1 }, "mindestabstand"]] as const) {
    try {
      await rufen("kollisionen.pruefen", p);
      assert.fail("Fehler erwartet");
    } catch (e) {
      if (e instanceof assert.AssertionError) throw e;
      const f = fehlerBild(e);
      assert.equal(f.kuerzel, "params");
      assert.match(JSON.stringify(f), new RegExp(wort));
    }
  }
});

// Stabilitäts-Durchgang 1.1: ein beim Namen genanntes, ausgeblendetes Teil fiel still aus dem Umfang – die Antwort war
// „Keine Kollision“. Jetzt sagt ein Fehler, woran es liegt; mit ausgeblendete: true wird es geprüft.
await test(`K25 Fern (${kernArt}): ausdrücklich genanntes ausgeblendetes Teil → Fehler mit Hinweis statt „Keine Kollision“; mit ausgeblendete: true 200 mm³; nur Kurven genannt → Fehler`, async () => {
  const w = await quader([0, 0, 0], [10, 10, 10]);
  laden({
    szene: szeneMit(
      obj("g", w, { name: "Gehaeuse" } as Partial<SzObjekt>),
      obj("d", w, { name: "Deckel", sichtbar: false, platzierung: verschiebung([8, 0, 0]) as number[] } as Partial<SzObjekt>), // 2 mm hinein: 2·10·10 = 200 mm³
      obj("f", w, { name: "Fern", platzierung: verschiebung([100, 0, 0]) as number[] } as Partial<SzObjekt>),
      { id: "k1", name: "Kurve", art: "kurve", handle: w, platzierung: [...EINS], sichtbar: true, gesperrt: false } as unknown as SzObjekt,
    ),
    auswahl: LEERE_AUSWAHL,
  });
  const fehler = async (p: Record<string, unknown>) => {
    try {
      await rufen("kollisionen.pruefen", p);
    } catch (e) {
      return fehlerBild(e);
    }
    return assert.fail(`Fehler erwartet: ${JSON.stringify(p)}`);
  };
  for (const p of [{ a: ["Deckel"] }, { a: ["Gehaeuse"], b: ["Deckel"] }, { a: ["Gehaeuse", "Deckel"] }, { a: ["Deckel"], b: "rest" }]) {
    const f = await fehler(p);
    assert.equal(f.kuerzel, "params", JSON.stringify(f));
    assert.match(f.text, /„Deckel“ ist ausgeblendet/);
    assert.match(f.text, /ausgeblendete: true/);
  }
  const mit = await rufen("kollisionen.pruefen", { a: ["Gehaeuse"], b: ["Deckel"], ausgeblendete: true });
  assert.equal(mit.kollisionen, 1);
  nahe(mit.befunde[0].volumen, 200, 1e-6, "Volumen 2·10·10");
  // rest und „alle“ filtern Ausgeblendete weiter still (wie die Oberfläche)
  assert.equal((await rufen("kollisionen.pruefen", { a: ["Gehaeuse"], b: "rest" })).kollisionen, 0);
  assert.equal((await rufen("kollisionen.pruefen", {})).kollisionen, 0);
  // nichts Prüfbares genannt: Fehler statt „Keine Kollision · 0 Teile“
  for (const p of [{ a: ["Kurve"] }, { a: ["Gehaeuse"], b: ["Kurve"] }]) {
    const f = await fehler(p);
    assert.equal(f.kuerzel, "params", JSON.stringify(f));
    assert.match(f.text, /keinen Körper oder Netzkörper/);
  }
  // Gegenprüfung 1.1: ein Gruppenname (importierte Baugruppe) – der Fehler sagt, dass es eine Gruppe ist
  laden({
    szene: { ...szeneMit(obj("g", w, { name: "Gehaeuse", gruppe: "m1" } as Partial<SzObjekt>), obj("f", w, { name: "Fern", gruppe: "m2", platzierung: verschiebung([100, 0, 0]) as number[] } as Partial<SzObjekt>)), gruppen: [{ id: "m1", name: "Modul", offen: true }, { id: "m2", name: "Modul", offen: true }, { id: "k", name: "Kopf", offen: true }] },
    auswahl: LEERE_AUSWAHL,
  });
  const einzeln = await fehler({ a: ["Kopf"] });
  assert.equal(einzeln.kuerzel, "nicht_gefunden", JSON.stringify(einzeln));
  assert.match(einzeln.text, /„Kopf“ ist eine Gruppe \(k\)/);
  const doppelt = await fehler({ a: ["Modul"] });
  assert.match(doppelt.text, /„Modul“ heißen 2 Gruppen \(m1, m2\)/);
  assert.match((await fehler({ a: ["Gibtsnicht"] })).text, /Objekt „Gibtsnicht“ gibt es nicht/);
});

await test(`K14 Befehl messen.kollisionen (${kernArt}): per Fern Meldung und Daten, kein Schritt; Oberfläche blättert und zeigt Linien`, async () => {
  const w = await quader([0, 0, 0], [10, 10, 10]);
  laden({ szene: szeneMit(obj("a", w), obj("b", w, { platzierung: verschiebung([10.3, 0, 0]) as number[] } as Partial<SzObjekt>), obj("c", w, { platzierung: verschiebung([-8, 0, 0]) as number[] } as Partial<SzObjekt>)), auswahl: LEERE_AUSWAHL });
  const vorher = verlaufEintraege().eintraege.length;
  const r = await rufen("befehl.ausfuehren", { id: "messen.kollisionen", antworten: ["mindestabstand=0,5", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r));
  assert.match(r.meldung.text, /1 Kollision, 1 zu nah/);
  assert.equal(r.daten.kollisionen, 1);
  assert.equal(r.daten.nah, 1);
  assert.equal(verlaufEintraege().eintraege.length, vorher, "kein Verlaufsschritt");
  // Oberfläche: Frage 1 → Enter → Ergebnis mit Liste, Linien, Paar wirkt gewählt; n blättert; Enter beendet, räumt auf
  const lauf = starten("messen.kollisionen", { quelle: "nutzer" });
  let f = await naechsteAnforderung(undefined, 2000);
  assert.ok(f?.gruppen?.some((g) => g.id === "umfang"), "Frage 1 mit Umfang");
  f!.beantworten({ art: "werte", werte: [0.5, 0.01] });
  f = await naechsteAnforderung(f, 20000);
  assert.ok(f?.wahl?.some((o) => o.wert === "naechstes"), `Frage 2: ${f?.hinweis}`);
  const liste = () => f!.gruppen!.find((g) => g.id === "befund")!;
  assert.equal(liste().ort, "seite");
  assert.equal(liste().liste, true);
  assert.match(liste().optionen[0].name, /^1\. Kollision „a“ – „c“: Volumen 200 mm³ · Tiefe 2 mm$/);
  assert.match(liste().optionen[1].name, /^2\. Zu nah „a“ – „b“: Abstand 0,3 mm$/);
  assert.equal(liste().optionen[0].an, true);
  const info = (f!.info as { name?: string; wert: string }[]).map((z) => `${z.name}: ${z.wert}`);
  assert.deepEqual(info.slice(1), ["Bereich: (0; 0; 0) … (2; 10; 10)", "Tiefste Stelle: " + info[2].slice("Tiefste Stelle: ".length), "Geprüft: 3 Teile, 2 nahe Paare · 2 exakt im Kern"]);
  assert.deepEqual(vorschauAuswahl.peek(), ["a", "c"]);
  assert.ok(hilfslinienFarbig.peek().some((l) => l.farbe === "fehler") && hilfslinienFarbig.peek().some((l) => l.farbe === "laengsfuge"));
  f!.beantworten({ art: "wahl", wert: "naechstes" });
  f = await naechsteAnforderung(f, 2000);
  assert.deepEqual(vorschauAuswahl.peek(), ["a", "b"]);
  assert.equal(liste().optionen[1].an, true);
  assert.match((f!.info as { wert: string }[])[1].wert, /^\(10; [^)]*\) → \(10,3; [^)]*\)$/, "Punktpaar des zweiten (Gegenflächen x = 10 und 10,3)");
  // Klick in der Liste springt zurück zum ersten
  f!.beantworten({ art: "wahl", gruppe: "befund", wert: "0" });
  f = await naechsteAnforderung(f, 2000);
  assert.deepEqual(vorschauAuswahl.peek(), ["a", "c"]);
  f!.beantworten({ art: "fertig" });
  assert.equal((await lauf).status, "fertig");
  assert.equal(hilfslinienFarbig.peek().length, 0);
  assert.equal(vorschauAuswahl.peek(), null);
  assert.equal(verlaufEintraege().eintraege.length, vorher, "auch über die Oberfläche kein Schritt");
});

await test(`K15 Kern scheitert an einem Paar (${kernArt}): es bleibt beim Netz statt abzubrechen`, async () => {
  const w = await quader([0, 0, 0], [10, 10, 10]);
  kernSetzen({ anfrage: (art, d, o) => (art === "boolean" ? Promise.reject(new KernFehler({ code: "geometrie_fehlgeschlagen", text: "simuliert" })) : kern.anfrage(art, d, o)) } as KernV2);
  try {
    const r = await kollisionenSzene(szeneMit(obj("a", w), obj("b", w, { platzierung: verschiebung([8, 0, 0]) as number[] } as Partial<SzObjekt>)), AUFTRAG());
    assert.equal(r.befunde.length, 1);
    assert.equal(r.befunde[0].art, "kollision");
    assert.equal(r.befunde[0].exakt, undefined, "nur Netz");
    assert.equal(r.netzOnly, 1);
    nahe(r.befunde[0].volumen, 200, 4, "Volumen aus dem Netz");
  } finally {
    kernSetzen(kern);
  }
});

await test(`K16 Szene mit 350 Würfeln aus dem Kern (${kernArt}), alles gegen alles mit Mindestabstand 0,5: Hüllen, feine Netze, Schmalphase, die ${EXAKT_MAX} nächsten Paare exakt`, async () => {
  // Raster 25 × 14, Teilung 10,3 (Lücke 0,3): waagrechte und senkrechte Nachbarn sind zu nah, diagonale 0,42 auch
  const w = await quader([0, 0, 0], [10, 10, 10]);
  const s = szeneMit(...Array.from({ length: 350 }, (_, i) => obj(`w${i}`, w, { platzierung: verschiebung([(i % 25) * 10.3, Math.floor(i / 25) * 10.3, 0]) as number[] } as Partial<SzObjekt>)));
  const t0 = performance.now();
  const r = await kollisionenSzene(s, AUFTRAG({ mindestabstand: 0.5 }));
  const ms = performance.now() - t0;
  // Nachbarn: 24·14 waagrecht + 25·13 senkrecht + 2·24·13 diagonal
  const paare = 24 * 14 + 25 * 13 + 2 * 24 * 13;
  console.log(`  350 Würfel: ${r.paare} nahe Paare, ${r.befunde.length} zu nah, ${r.exakt} exakt, ${ms.toFixed(0)} ms`);
  assert.equal(r.befunde.length, paare);
  assert.equal(r.exakt, EXAKT_MAX);
  // bestätigt werden die nächsten zuerst: alle exakten sind Seitennachbarn (0,3), keine Diagonalen (0,3·√2)
  assert.ok(r.befunde.filter((b) => b.exakt).every((b) => Math.abs(b.abstand - 0.3) < 1e-6), "exakt nur die 0,3er");
  assert.ok(r.befunde.filter((b) => !b.exakt).every((b) => Math.abs(b.abstand - 0.3) < 1e-3 || Math.abs(b.abstand - 0.3 * Math.SQRT2) < 1e-3), "Netz: 0,3 bzw. 0,42");
  assert.ok(ms < zeitGrenze(60_000), `${ms.toFixed(0)} ms`);
});

// Prüfer-Fund 1 mit Kern: der Kern bestätigt das Volumen, das Urteil hing an der Netz-Tiefe (0 → „Berührung“)
await test(`K20 schräg gekreuzte Balken mit Kern (${kernArt}): Kollision, Volumen b³/sin w exakt, Tiefe b, Bereich = Raute; Pressung unter der Toleranz bleibt Berührung`, async () => {
  for (const [L, b, w] of [[400, 2, 45], [400, 3, 60], [200, 1, 45], [100, 0.5, 30]] as const) {
    const h = await quaderK([-L / 2, -b / 2, 0], [L, b, b]);
    const r = await kollisionenSzene(lebend(szeneMit(obj("a", h), obj("b", h, { platzierung: drehung([0, 0, 1], w) as number[] } as Partial<SzObjekt>))), AUFTRAG());
    const was = `${L} × ${b} × ${b}, ${w}°`;
    assert.equal(r.befunde.length, 1, `${was}: ${JSON.stringify(r.befunde)}`);
    const f = r.befunde[0], s = Math.sin((w * Math.PI) / 180), c = Math.cos((w * Math.PI) / 180);
    assert.equal(f.art, "kollision", was);
    assert.equal(f.exakt, true, was);
    assert.equal(r.beruehrungen, 0, was);
    nahe(f.volumen, b ** 3 / s, 1e-6 * b ** 3, `Volumen ${was}`);
    nahe(f.tiefe, b, 0.02 * b, `Tiefe ${was}`);
    // Bereich exakt aus der Hülle des Kern-Schnitts: x ±(1 + cos w)·b/(2 sin w), y ±b/2, z 0 … b
    const xr = ((1 + c) * b) / (2 * s);
    for (const [k, lo, hi] of [[0, -xr, xr], [1, -b / 2, b / 2], [2, 0, b]] as const) nahe(f.min?.[k], lo, 1e-6, `min ${k} ${was}`), nahe(f.max?.[k], hi, 1e-6, `max ${k} ${was}`);
  }
  // Stift Ø 10,016 in Bohrung Ø 10 (Pressung 0,008 < Toleranz 0,01), um die Achse gedreht: Berührung, mit und ohne Kern
  const loch = (await k().anfrage("boolean", { art: "abziehen", ziel: await quaderK([0, 0, 0], [30, 30, 10]), werkzeuge: [await zylinderK([15, 15, -1], 5, 12)] })).koerper;
  const stift = await zylinderK([15, 15, -5], 5.008, 20);
  const s = lebend(szeneMit(obj("block", loch), obj("stift", stift, { platzierung: drehung([0, 0, 1], 1.25, [15, 15, 0]) as number[] } as Partial<SzObjekt>)));
  for (const exakt of [true, false]) {
    const r = await kollisionenSzene(s, AUFTRAG({ exakt }));
    assert.equal(r.befunde.length, 0, `exakt ${exakt}: ${JSON.stringify(r.befunde)}`);
    assert.equal(r.beruehrungen, 1);
  }
});

// Prüfer-Fund 2: das Budget EXAKT_MAX geht nicht an Flächenkontakte, deren Urteil feststeht
await test(`K21 Kern-Bestätigung neben 200 Flächenkontakten (${kernArt}): knappe und echte Befunde zuerst, Kontakte ohne Befund kosten nichts`, async () => {
  const w = await quaderK([0, 0, 0], [10, 10, 10]);
  // Zylinder Ø 10 exakt 0,198 auseinander, je 1° um die eigene Achse gedreht: im Netz bis zu zwei Sehnen weiter (≥ 0,2)
  const zylA = await zylinderK([0, 100, 0], 5, 10), zylB = await zylinderK([10.198, 100, 0], 5, 10);
  const reihe = Array.from({ length: 201 }, (_, i) => obj(`r${i}`, w, { platzierung: verschiebung([10 * i, 0, 0]) as number[] } as Partial<SzObjekt>));
  const paar = [obj("c1", w, { platzierung: verschiebung([0, 50, 0]) as number[] } as Partial<SzObjekt>), obj("c2", w, { platzierung: verschiebung([10.3, 50, 0]) as number[] } as Partial<SzObjekt>)];
  const zyl = [obj("A", zylA, { platzierung: drehung([0, 0, 1], 1, [0, 100, 0]) as number[] } as Partial<SzObjekt>), obj("B", zylB, { platzierung: drehung([0, 0, 1], 1, [10.198, 100, 0]) as number[] } as Partial<SzObjekt>)];
  const ineinander = [obj("d1", w, { platzierung: verschiebung([0, 150, 0]) as number[] } as Partial<SzObjekt>), obj("d2", w, { platzierung: verschiebung([8, 150, 0]) as number[] } as Partial<SzObjekt>)];
  const s = lebend(szeneMit(...reihe, ...paar, ...zyl, ...ineinander));
  const zaehler: Record<string, number> = {};
  kernSetzen({ anfrage: (art, d, o) => ((zaehler[art] = (zaehler[art] ?? 0) + 1), kern.anfrage(art, d, o)) } as KernV2);
  try {
    const finde = (r: Awaited<ReturnType<typeof kollisionenSzene>>, x: string, y: string) => r.befunde.find((b) => [b.a, b.b].sort().join() === [x, y].sort().join());
    // Mindestabstand 0,2: A–B liegt im Netz knapp darüber – der Kern zuerst, exakt 0,198; die Kontakte sind zu nah (0)
    const knapp = await kollisionenSzene(s, AUFTRAG({ mindestabstand: 0.2 }));
    const ab0 = finde(knapp, "A", "B");
    assert.ok(ab0?.exakt, `A–B exakt: ${JSON.stringify(ab0)}`);
    nahe(ab0!.abstand, 0.198, 1e-6, "A–B exakt");
    assert.equal(knapp.befunde.filter((b) => b.art === "nah" && b.abstand < 1e-9).length, 200, "Kontakte zu nah");
    assert.equal(finde(knapp, "d1", "d2")?.exakt, true, "Kollision d1–d2 exakt");
    // Mindestabstand 0,5: die echten Befunde (c1–c2 0,3, A–B) vor den 200 Kontakten
    const spiel = await kollisionenSzene(s, AUFTRAG({ mindestabstand: 0.5 }));
    for (const [x, y] of [["c1", "c2"], ["A", "B"], ["d1", "d2"]]) assert.equal(finde(spiel, x, y)?.exakt, true, `${x}–${y} exakt`);
    assert.equal(spiel.exakt, EXAKT_MAX);
    // ohne Mindestabstand sind die Kontakte Berührungen: kein Kern-Aufruf für sie – nur der Schnitt von d1–d2
    for (const k of Object.keys(zaehler)) delete zaehler[k];
    const nur = await kollisionenSzene(s, AUFTRAG());
    assert.equal(nur.befunde.length, 1);
    assert.equal(nur.befunde[0].exakt, true);
    assert.equal(nur.beruehrungen, 200);
    assert.equal(nur.exakt, 1, "nur d1–d2 im Kern");
    assert.equal(zaehler.boolean ?? 0, 1, `boolean ${zaehler.boolean}`);
    assert.equal(zaehler.messen ?? 0, 0, `messen ${zaehler.messen}`);
  } finally {
    kernSetzen(kern);
  }
});

// Prüfer-Fund 3: Hüllen nur im Umfang, aus einem eigenen Speicher (auch über 256 Teile) oder dem Anzeige-Netz
await test(`K22 Hüllen (${kernArt}): „Auswahl untereinander“ fragt nur ihre Teile ab, ein zweiter Lauf mit 300 Teilen keins, das Anzeige-Netz ersetzt info`, async () => {
  const neu = () => Promise.all(Array.from({ length: 300 }, () => quaderK([0, 0, 0], [10, 10, 10])));
  const platziert = (hs: Handle[]) => hs.map((h, i) => obj(`p${i}`, h, { platzierung: verschiebung([(i % 20) * 30, Math.floor(i / 20) * 30, 0]) as number[] } as Partial<SzObjekt>));
  const [w1, w2] = [await quaderK([0, 0, 0], [10, 10, 10]), await quaderK([0, 0, 0], [10, 10, 10])];
  const zwei = [obj("w1", w1, { platzierung: verschiebung([0, 0, 100]) as number[] } as Partial<SzObjekt>), obj("w2", w2, { platzierung: verschiebung([8, 0, 100]) as number[] } as Partial<SzObjekt>)];
  const s = lebend(szeneMit(...platziert(await neu()), ...zwei));
  let infos = 0;
  kernSetzen({ anfrage: (art, d, o) => (art === "info" && infos++, kern.anfrage(art, d, o)) } as KernV2);
  try {
    const liste = await kollisionenSzene(s, AUFTRAG({ umfang: { art: "liste", ids: ["w1", "w2"] }, exakt: false }));
    assert.equal(liste.befunde.length, 1);
    assert.equal(liste.koerper, 2);
    assert.equal(infos, 2, "nur die zwei Würfel");
    infos = 0;
    assert.equal((await kollisionenSzene(s, AUFTRAG({ exakt: false }))).befunde.length, 1);
    assert.equal(infos, 300, "erster Lauf: die übrigen 300");
    infos = 0;
    assert.equal((await kollisionenSzene(s, AUFTRAG({ exakt: false }))).koerper, 302);
    assert.equal(infos, 0, "zweiter Lauf: alle aus dem Speicher");
    // frische Teile mit Anzeige-Netz (wie in der Ansicht): Hülle aus den Eckpunkten ± Sehne, kein info
    const frisch = await neu();
    const s2 = lebend(szeneMit(...platziert(frisch), ...zwei));
    const netze = new Map(await Promise.all(frisch.map(async (h) => [h, await k().anfrage("tessellieren", { handle: h, qualitaet: "anzeige" })] as const)));
    anzeigeNetzQuelleSetzen((h) => netze.get(h));
    infos = 0;
    const mitNetz = await kollisionenSzene(s2, AUFTRAG({ exakt: false }));
    assert.equal(infos, 0, "Hüllen aus den Anzeige-Netzen");
    assert.equal(mitNetz.befunde.length, 1);
    assert.equal(mitNetz.koerper, 302);
  } finally {
    anzeigeNetzQuelleSetzen(() => undefined);
    kernSetzen(kern);
  }
});

// Integration 1.1 (Baugruppen + Kollisionen): unbearbeitete Importe zeichnet die Ansicht nur grob („vorschau“), ihre Hülle
// steht im Hüllen-Speicher der Baugruppen (app/infos.ts huelleMelden, ± Sehne) – die Breitphase nimmt sie ohne `info`
await test(`K23 Hüllen (${kernArt}): gemerkte Hüllen grober Netze ersetzen info, ihre Toleranz macht sie nie zu klein`, async () => {
  const neu = () => Promise.all(Array.from({ length: 300 }, () => quaderK([0, 0, 0], [10, 10, 10])));
  const platziert = (hs: Handle[]) => hs.map((h, i) => obj(`q${i}`, h, { platzierung: verschiebung([(i % 20) * 30, Math.floor(i / 20) * 30, 0]) as number[] } as Partial<SzObjekt>));
  const frisch = await neu();
  // wie ein grobes Netz mit Sehne 0,5: Eckpunkte bis 0,5 innen – erst ± Toleranz wieder die ganze Form
  for (const h of frisch) huelleMelden(h, { min: [0.5, 0.5, 0.5], max: [9.5, 9.5, 9.5], toleranz: 0.5 });
  // zwei Würfel mit 0,4 Überlappung in X: ohne die Toleranz lägen ihre Hüllen (9,5 bzw. 9,6 + 0,5) getrennt
  const [w1, w2] = [await quaderK([0, 0, 0], [10, 10, 10]), await quaderK([0, 0, 0], [10, 10, 10])];
  for (const h of [w1, w2]) huelleMelden(h, { min: [0.5, 0.5, 0.5], max: [9.5, 9.5, 9.5], toleranz: 0.5 });
  const zwei = [obj("v1", w1, { platzierung: verschiebung([0, 0, 100]) as number[] } as Partial<SzObjekt>), obj("v2", w2, { platzierung: verschiebung([9.6, 0, 100]) as number[] } as Partial<SzObjekt>)];
  const s = lebend(szeneMit(...platziert(frisch), ...zwei));
  let infos = 0;
  kernSetzen({ anfrage: (art, d, o) => (art === "info" && infos++, kern.anfrage(art, d, o)) } as KernV2);
  try {
    const r = await kollisionenSzene(s, AUFTRAG({ exakt: false }));
    assert.equal(infos, 0, "Hüllen aus dem Speicher der Baugruppen");
    assert.equal(r.koerper, 302);
    assert.equal(r.befunde.length, 1, "nur v1–v2 überlappen (0,4 mm)");
    const b = r.befunde[0];
    assert.deepEqual([b.a, b.b].sort(), ["v1", "v2"]);
    // Überlappung 0,4 × 10 × 10 = 40 mm³ (analytisch), aus dem Netz bis auf das Raster
    assert.ok(b.volumen !== undefined && Math.abs(b.volumen - 40) < 4, `Volumen ${b.volumen}`);
  } finally {
    kernSetzen(kern);
  }
});

console.log(`\n${n} Tests grün (${kernArt})`);
process.exit(0);
