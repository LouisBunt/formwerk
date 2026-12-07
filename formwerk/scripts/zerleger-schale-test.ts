// STL-Zerleger für offene Flächen (1.2, zerleger/schale.ts): Dreiecke an den Ebenen zugeschnitten, keine Deckel,
// Zellen um die Zugabe 2 × Wand + 1 mm kleiner geplant, damit das Stück nach „Druckfertig“ noch ins Bett passt.
// Sollwerte: Halbkugel-Schale Ø 400 (400 × 400 × 200), Bett 220 × 220 × 220, Rand 5 → nutzbar 210 × 210 × 220;
//   Wand 2,4 → Zugabe 5,8 → Stück höchstens 204,2 × 204,2 × 214,2 → Raster 2 × 2 × 1 (Zellen 200 × 200 × 200), 4 Stücke.
//   Wand 5 → Zugabe 11 → 199 × 199 × 209 → Raster 3 × 3 × 1.
// Abnahme: Σ Fläche der Stücke = Fläche der Schale (± 0,1 %), jede Schnittkante auf beiden Seiten gleich, jedes Stück
//   ≤ Bett − Zugabe, je Stück druckfertigRechnen (Wand 2,4) passt ins nutzbare Bett; der Befehl nimmt den Weg selbst,
//   das Ergebnis ist die Gruppe „… zerlegt“, „Druckfertig“ mit „ganze Gruppe“ läuft direkt darauf. Geschlossene
//   Körper gehen den alten Weg (zerleger-test).
//   node scripts/zerleger-schale-test.ts [--kern=nativ] [--nur=8,9]
import assert from "node:assert/strict";
import { kernSetzen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { aktiv, meldung } from "../src/befehle/rahmen.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import type { Vec3 } from "../src/kern2/protokoll.ts";
import { netzBefehleAnmelden } from "../src/netz/befehle.ts";
import { druckfertigRechnen } from "../src/netz/druckfertig.ts";
import { aufbereiten, pruefen } from "../src/netz/netz.ts";
import { netzAnlegen } from "../src/netz/objekte.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { netzDienst, netzDienstSetzen } from "../src/netz/dienst.ts";
import { NetzFehler } from "../src/netz/typen.ts";
import { fastDicht, netzFlaeche, offeneKanten, polygonTeilen, SCHALE_START, schalePlanen, schaleVorbereiten, schaleZerlegen, schaleZerlegenStueckweise, schaleZugabe, schnittKanten } from "../src/zerleger/schale.ts";
import { passtGedreht, zerlegerPlanen, zerlegerVorbereiten } from "../src/zerleger/plan.ts";
import { zerlegerAnmelden } from "../src/zerleger/befehl.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden() {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
grundwerkzeugeAnmelden();
netzBefehleAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
zerlegerAnmelden();

let n = 0;
const nur = process.argv.find((a) => a.startsWith("--nur="))?.split("=")[1]?.split(","); // z. B. --nur=8,9
const test = async (name: string, f: () => Promise<void> | void) => {
  if (nur && !nur.includes(name.split(".")[0])) return;
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "zerleger-schale-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
const objekt = (id: string) => zustand.peek().szene.objekte.get(id) as SzObjekt;

// ── Netze von Hand ───────────────────────────────────────────────────────────────────────────────────────────
// Offene Halbkugel-Schale (z ≥ 0, Rand in z = 0) um den Ursprung, Radius R, Windung nach außen
function halbkugel(R: number, nu = 96, nv = 24): NetzDaten {
  const p: number[] = [0, 0, R];
  for (let j = 1; j <= nv; j++) {
    const th = ((Math.PI / 2) * j) / nv;
    for (let i = 0; i < nu; i++) {
      const ph = (2 * Math.PI * i) / nu;
      p.push(R * Math.sin(th) * Math.cos(ph), R * Math.sin(th) * Math.sin(ph), R * Math.cos(th));
    }
  }
  const ix: number[] = [];
  const ring = (j: number, i: number) => 1 + (j - 1) * nu + (i % nu);
  for (let i = 0; i < nu; i++) ix.push(0, ring(1, i), ring(1, i + 1));
  for (let j = 1; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
      ix.push(a, d, c, a, c, b);
    }
  return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
}
// Würfel (Kante a, Ecke im Ursprung), dicht
function wuerfel(a: number): NetzDaten {
  const P = (x: number, y: number, z: number) => [x * a, y * a, z * a];
  const q = (p: number[], r: number[], s: number[], t: number[]) => [...p, ...r, ...s, ...p, ...s, ...t];
  return aufbereiten(new Float32Array([
    ...q(P(0, 0, 0), P(0, 1, 0), P(1, 1, 0), P(1, 0, 0)), ...q(P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)),
    ...q(P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)), ...q(P(0, 1, 0), P(0, 1, 1), P(1, 1, 1), P(1, 1, 0)),
    ...q(P(0, 0, 0), P(0, 0, 1), P(0, 1, 1), P(0, 1, 0)), ...q(P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1)),
  ])).netz;
}
// Offener Zylindermantel um die Z-Achse (Radius r, z = 0 … h), Bogen von φ0 bis φ1 – φ1 − φ0 = π: Rinne, 2π: Rohr
function mantel(r: number, h: number, phi0: number, phi1: number, nu = 64, nz = 16): NetzDaten {
  const rund = Math.abs(phi1 - phi0 - 2 * Math.PI) < 1e-12;
  const spalten = rund ? nu : nu + 1;
  const p: number[] = [];
  for (let k = 0; k <= nz; k++)
    for (let i = 0; i < spalten; i++) {
      const ph = phi0 + ((phi1 - phi0) * i) / nu;
      p.push(r * Math.cos(ph), r * Math.sin(ph), (h * k) / nz);
    }
  const ix: number[] = [];
  const at = (k: number, i: number) => k * spalten + (i % spalten);
  for (let k = 0; k < nz; k++)
    for (let i = 0; i < nu; i++) {
      const a = at(k, i), b = at(k, i + 1), c = at(k + 1, i + 1), d = at(k + 1, i);
      ix.push(a, b, c, a, c, d);
    }
  return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
}
const BETT: Vec3 = [220, 220, 220];
const NUTZ: Vec3 = [210, 210, 220];
const ZUGABE = 2 * 2.4 + 1; // 5,8

// Maße eines Netzes nach der Drehung R (Drucklage)
function gedrehtGroesse(n: NetzDaten, R: readonly number[]): Vec3 {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const P = n.positionen;
  for (let i = 0; i < P.length; i += 3) {
    const q = anwenden(R as never, [P[i], P[i + 1], P[i + 2]]);
    for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], q[a])), (max[a] = Math.max(max[a], q[a]));
  }
  return [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
}

const schale = halbkugel(200);
const v = schaleVorbereiten(schale, "Schale");
const plan = schalePlanen(v, { bett: BETT });
const erg = schaleZerlegen(v, plan);

await test("1. Offene Halbkugel erkannt, Plan: Zugabe 5,8, Raster 2 × 2 × 1, Stück höchstens 204,2 × 204,2 × 214,2", () => {
  assert.equal(offeneKanten(schale), 96, "der Rand: 96 offene Kanten");
  assert.equal(offeneKanten(wuerfel(10)), 0, "der Würfel ist dicht");
  assert.equal(SCHALE_START.wand, 2.4);
  assert.equal(schaleZugabe(2.4), ZUGABE);
  assert.equal(plan.zugabe, ZUGABE);
  assert.deepEqual(plan.nutz, NUTZ);
  plan.zelleMax.forEach((x, a) => assert.ok(Math.abs(x - (NUTZ[a] - ZUGABE)) < 1e-9, `Stück höchstens ${a}`));
  assert.deepEqual(plan.raster, [2, 2, 1]);
  assert.ok(plan.ok, plan.fehler.join(" · "));
  assert.ok(plan.hinweise.some((h) => /Dübel und Stab gibt es bei offenen Flächen nicht/.test(h)));
  // Wand 5: Zugabe 11 → 199 – die Zellen 200 passen nicht mehr → 3 × 3 × 1
  assert.deepEqual(schalePlanen(v, { bett: BETT, wand: 5 }).raster, [3, 3, 1]);
  // Schnitte von Hand, Zelle zu groß: Fehler im Plan
  const hand = schalePlanen(v, { bett: BETT, schnittart: "hand", schnitte: [[0], [], []] });
  assert.ok(!hand.ok && /zu groß/.test(hand.fehler[0]), hand.fehler.join(" · "));
});

await test("2. Vier offene Stücke, Σ Fläche = Fläche der Schale (± 0,1 %), keine Deckel, jedes Stück ≤ Bett − Zugabe", () => {
  assert.deepEqual(erg.fehler, []);
  assert.equal(erg.teile.length, 4);
  const summe = erg.teile.reduce((s, t) => s + netzFlaeche(t.netz), 0);
  assert.ok(Math.abs(summe - v.flaeche) <= 1e-3 * v.flaeche, `Σ ${summe} statt ${v.flaeche}`);
  assert.ok(erg.flaeche.ok);
  // Zum Vergleich die Kugelformel: die Schale ist ein feines Netz, ihre Fläche liegt knapp unter 2πR²
  assert.ok(v.flaeche < 2 * Math.PI * 200 ** 2 && v.flaeche > 0.99 * 2 * Math.PI * 200 ** 2);
  for (const t of erg.teile) {
    const g = t.max.map((x, a) => x - t.min[a]);
    assert.ok(passtGedreht(g, NUTZ.map((x) => x - ZUGABE)), `Stück ${t.nr}: ${g.join(" × ")} mm`);
    assert.ok(t.lage.passt);
    // Drucklage: größte Ausdehnung flach – die Höhe ist die kleinste Ausdehnung
    assert.ok(Math.abs(t.lage.groesse[2] - Math.min(...g)) < 1e-6, `Stück ${t.nr}: Höhe ${t.lage.groesse[2]}`);
    const p = pruefen(t.netz);
    assert.ok(p.offeneKanten > 0, "offen geblieben (keine Deckel)");
    assert.equal(p.teile, 1, "ein Zusammenhangsteil");
    // keine Fläche in einer Schnittebene (Deckel hätten dort Dreiecke)
    const P = t.netz.positionen, I = t.netz.indizes;
    for (let i = 0; i < I.length; i += 3) {
      const a = 3 * I[i], b = 3 * I[i + 1], c = 3 * I[i + 2];
      for (const ax of [0, 1, 2])
        for (const lage of plan.schnitte[ax].map(Math.fround)) assert.ok(!(P[a + ax] === lage && P[b + ax] === lage && P[c + ax] === lage), `Stück ${t.nr}: Dreieck in der Schnittebene (Deckel)`);
    }
  }
});

await test("3. Jede Schnittkante ist auf beiden Seiten gleich (Punkt für Punkt); zusammengefügt bleibt nur der Rand offen", () => {
  let geprueft = 0;
  for (const a of [0, 1, 2] as const)
    plan.schnitte[a].forEach((c, s) => {
      const schluessel = (seite: number) =>
        schnittKanten(erg.teile.filter((t) => plan.zellen[t.zelle].ijk[a] === seite), [[], [], []].map((_, b) => (b === a ? [c] : [])) as never)
          .filter((k) => k[0][a] === Math.fround(c))
          .map((k) => k.map((p) => p.join(",")).sort().join(" | "))
          .sort();
      const unten = schluessel(s), oben = schluessel(s + 1);
      assert.ok(unten.length > 0, `Ebene ${"XYZ"[a]} ${c}: Schnittkanten da`);
      assert.deepEqual(unten, oben, `Ebene ${"XYZ"[a]} ${c}`);
      geprueft += unten.length;
    });
  assert.ok(geprueft >= 4 * 24, `${geprueft} Schnittkanten`);
  // Alle Stücke zusammen, verschweißt: offen ist nur der Rand der Schale (z = 0), keine Naht
  const pos: number[] = [], ix: number[] = [];
  for (const t of erg.teile) {
    const o = pos.length / 3;
    pos.push(...t.netz.positionen);
    for (const i of t.netz.indizes) ix.push(i + o);
  }
  const ganz = aufbereiten(new Float32Array(pos), new Uint32Array(ix)).netz;
  const kanten = new Map<string, number>();
  for (let i = 0; i < ganz.indizes.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const x = ganz.indizes[i + j], y = ganz.indizes[i + ((j + 1) % 3)];
      const s = x < y ? `${x},${y}` : `${y},${x}`;
      kanten.set(s, (kanten.get(s) ?? 0) + 1);
    }
  for (const [s, z] of kanten)
    if (z === 1) for (const i of s.split(",").map(Number)) assert.ok(Math.abs(ganz.positionen[3 * i + 2]) < 1e-3, `offene Kante abseits des Rands bei ${[...ganz.positionen.slice(3 * i, 3 * i + 3)].join(", ")}`);
  // Polygon-Teilen: Punkte in der Ebene gehören zu beiden Seiten, ein Dreieck in der Ebene nur nach unten
  const [u, o] = polygonTeilen([[0, 0, 0], [0, 1, 0], [0, 0, 1]], 0, 0);
  assert.ok(u && !o, "Dreieck in der Ebene: nur unten");
  const [u2, o2] = polygonTeilen([[-1, 0, 0], [1, 0, 0], [1, 1, 0]], 0, 0);
  assert.equal(u2!.length, 3);
  assert.equal(o2!.length, 4);
  assert.deepEqual(u2![1], [0, 0, 0]);
});

await test("4. Je Stück druckfertigRechnen (Wand 2,4, offene Fläche) läuft und passt in Drucklage ins nutzbare Bett", () => {
  for (const t of erg.teile) {
    const r = druckfertigRechnen(t.netz, { innenEntfernen: false, dicke: 2.4, richtung: "aussen", aufloesung: 0, mindest: 1 });
    assert.equal(r.bericht.geschlossen, false, "als offene Fläche verdickt");
    const vorher = gedrehtGroesse(t.netz, t.lage.drehung), nachher = gedrehtGroesse(r.netz, t.lage.drehung);
    for (let a = 0; a < 3; a++) {
      assert.ok(nachher[a] <= NUTZ[a] + 1e-6, `Stück ${t.nr}: ${nachher.map((x) => x.toFixed(2)).join(" × ")} mm passt nicht in ${NUTZ.join(" × ")}`);
      assert.ok(nachher[a] > vorher[a], "die Wand ist dazugekommen");
      assert.ok(nachher[a] - vorher[a] <= ZUGABE, `Stück ${t.nr}: um ${nachher[a] - vorher[a]} gewachsen – mehr als die Zugabe`);
    }
    console.log(`   Stück ${t.nr}: ${vorher.map((x) => x.toFixed(1)).join(" × ")} → ${nachher.map((x) => x.toFixed(1)).join(" × ")} mm (Rechenweite ${r.bericht.aufloesung.toFixed(2)})`);
  }
});

await test("5. Befehl: offenes Netz wird erkannt und geteilt – Gruppe „… zerlegt“, Meldung in Alltagssprache", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const id = await netzAnlegen("Schulterstück", schale.positionen, schale.indizes);
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: ["bettX=220", "bettY=220", "bettZ=220", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 800));
  const sz = zustand.peek().szene;
  assert.ok(!sz.objekte.has(id), "das Original weicht den Stücken");
  const gruppe = sz.gruppen.find((g) => g.name === "Schulterstück zerlegt");
  assert.ok(gruppe, "Gruppe „Schulterstück zerlegt“");
  const stuecke = [...sz.objekte.values()].filter((o) => o.gruppe === gruppe.id);
  assert.equal(stuecke.length, 4);
  const text = meldung.peek()?.text ?? "";
  assert.match(text, /offene Fläche: in 4 Stücke geteilt/);
  assert.match(text, /„Druckfertig“ mit „ganze Gruppe“/);
  assert.match(text, /Dübel und Stab gibt es bei offenen Flächen nicht/);
  assert.doesNotMatch(text, /Netzkörper|Manifold|mannigfaltig|nicht manifold/i);
  let f = 0;
  for (const o of stuecke) f += netzFlaeche((o as Extract<SzObjekt, { art: "netz" }>).netz);
  assert.ok(Math.abs(f - v.flaeche) <= 1e-3 * v.flaeche, "Σ Fläche");
});

await test("6. „Druckfertig“ mit „ganze Gruppe“ läuft direkt auf den Stücken; jedes passt danach (Platzierung) ins Bett", async () => {
  // klein, damit es schnell geht: Schale Ø 120, Bett 80 → nutzbar 70, Stück höchstens 64,2 → 2 × 2 × 1
  await rufen("projekt.neu", { verwerfen: true });
  const klein = halbkugel(60, 48, 12);
  const id = await netzAnlegen("Kappe", klein.positionen, klein.indizes);
  const r = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: ["bettX=80", "bettY=80", "bettZ=80", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 800));
  const sz = zustand.peek().szene;
  const gruppe = sz.gruppen.find((g) => g.name === "Kappe zerlegt")!;
  const ids = [...sz.objekte.values()].filter((o) => o.gruppe === gruppe.id).map((o) => o.id);
  assert.equal(ids.length, 4);
  const d = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [ids[0]] }, antworten: ["umfang=gruppe", "dicke=2.4", "fertig"] });
  assert.equal(d.status, "fertig", JSON.stringify(d).slice(0, 600));
  assert.deepEqual([...(d.geaendert ?? [])].sort(), [...ids].sort(), "alle Stücke der Gruppe");
  for (const i of ids) {
    const o = objekt(i) as Extract<SzObjekt, { art: "netz" }>;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < o.netz.positionen.length; k += 3) {
      const q = anwenden(o.platzierung, [o.netz.positionen[k], o.netz.positionen[k + 1], o.netz.positionen[k + 2]]);
      for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], q[a])), (max[a] = Math.max(max[a], q[a]));
    }
    const g = max.map((x, a) => x - min[a]);
    assert.ok(g[0] <= 70 + 1e-6 && g[1] <= 70 + 1e-6 && g[2] <= 80 + 1e-6, `${o.name}: ${g.map((x) => x.toFixed(2)).join(" × ")} mm`);
    assert.ok(pruefen(o.netz).geschlossen, `${o.name}: dicht verdickt`);
  }
});

await test("7. Geschlossener Körper geht weiter den alten Weg (Dübel, keine Zugabe)", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const w = wuerfel(150);
  const id = await netzAnlegen("Block", w.positionen, w.indizes);
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: ["bettX=100", "bettY=200", "bettZ=200", "kanaele=keine", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 800));
  const text = meldung.peek()?.text ?? "";
  assert.match(text, /„Block“ in 2 Teile zerlegt/);
  assert.doesNotMatch(text, /offene Fläche/);
});

await test("8. Fast dichter Körper (Kugel-Scan mit kleinem Loch) wird nicht still zur Fläche – der Befehl lehnt ab und rät zum Reparieren", async () => {
  // geschlossene Kugel Ø 150: Halbkugel plus Spiegelbild, am Äquator verschweißt; ein Dreieck fehlt → 3 offene Kanten
  const hk = halbkugel(75, 48, 12);
  const oben = Float32Array.from(hk.positionen, (x) => (Math.abs(x) < 1e-6 ? 0 : x)); // Äquator genau in z = 0
  const unten = Float32Array.from(oben, (x, i) => (i % 3 === 2 && x !== 0 ? -x : x));
  const ix = [...hk.indizes];
  for (let i = 0; i < hk.indizes.length; i += 3) ix.push(hk.indizes[i] + hk.positionen.length / 3, hk.indizes[i + 2] + hk.positionen.length / 3, hk.indizes[i + 1] + hk.positionen.length / 3);
  const kugel = aufbereiten(new Float32Array([...oben, ...unten]), new Uint32Array(ix)).netz;
  assert.equal(pruefen(kugel).geschlossen, true, "die Kugel ist dicht");
  const ohne: NetzDaten = { positionen: kugel.positionen, indizes: Uint32Array.from([...kugel.indizes.slice(0, 600), ...kugel.indizes.slice(603)]) };
  const sv = schaleVorbereiten(ohne, "Scan");
  assert.equal(sv.offeneKanten, 3);
  assert.ok(fastDicht(sv), `Löcher ${sv.lochFlaeche} mm² bei ${sv.flaeche} mm² Fläche`);
  // echte offene Flächen: Halbkugel (Rand umspannt ½ der Fläche), Rinne, Rohr (zwei Enden, die sich nicht aufheben)
  assert.ok(!fastDicht(v), "die Halbkugel ist eine echte offene Fläche");
  assert.ok(Math.abs(v.lochFlaeche - Math.PI * 200 ** 2) < 0.01 * Math.PI * 200 ** 2, `Halbkugel: Loch ${v.lochFlaeche} mm²`);
  assert.ok(!fastDicht(schaleVorbereiten(mantel(90, 408, 0, Math.PI), "Rinne")));
  const rohr = schaleVorbereiten(mantel(90, 100, 0, 2 * Math.PI), "Rohr");
  assert.ok(!fastDicht(rohr) && rohr.lochFlaeche > 1.9 * Math.PI * 90 ** 2 * 0.99, `Rohr: Löcher ${rohr.lochFlaeche} mm²`);
  await rufen("projekt.neu", { verwerfen: true });
  const id = await netzAnlegen("Scan", ohne.positionen, ohne.indizes);
  await assert.rejects(
    rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: ["bettX=100", "bettY=100", "bettZ=100", "fertig"] }),
    (e: Error) => /fast geschlossen/.test(e.message) && /Netz reparieren/.test(e.message) && !/Manifold|mannigfaltig/i.test(e.message),
  );
  assert.ok(zustand.peek().szene.objekte.has(id), "das Teil bleibt unverändert");
  assert.ok(!zustand.peek().szene.gruppen.some((g) => g.name === "Scan zerlegt"));
});

await test("9. Gegenprobe: der alte Körperweg lehnt die offene Halbkugel ab (darum der eigene Weg)", async () => {
  // Die Erkennung im Befehl: „schalen“ scheitert reparierbar …
  await assert.rejects(netzDienst().anfrage("schalen", { netz: schale, koerper: false }), (e: unknown) => e instanceof NetzFehler && e.reparierbar);
  // … und der alte Weg (Körper vorbereiten, planen, schneiden) kommt mit der offenen Fläche nicht durch
  await assert.rejects(async () => {
    const zv = zerlegerVorbereiten(schale, "Schale");
    const zp = zerlegerPlanen(zv, { bett: BETT, kanaele: "keine" });
    await netzDienst().anfrage("zerlegen", { netz: zv.netz, plan: zp, koerper: false });
  });
});

await test("10. Rinne 180 × 90 × 408 (Schnitt quer zu Z, Stück 204 mm am Limit): Drucklage gedreht, Fugen gleich, druckfertig passt", () => {
  const rinne = mantel(90, 408, 0, Math.PI, 96, 35); // 35 Reihen: die Ebene z = 204 schneidet durch Dreiecke
  const rv = schaleVorbereiten(rinne, "Rinne");
  const rp = schalePlanen(rv, { bett: BETT });
  assert.deepEqual(rp.raster, [1, 1, 2], "nur quer zu Z geschnitten");
  assert.ok(Math.abs(rp.schnitte[2][0] - 204) < 1e-6);
  const re = schaleZerlegen(rv, rp);
  assert.deepEqual(re.fehler, []);
  assert.equal(re.teile.length, 2);
  assert.ok(re.flaeche.ok);
  // die Z-Fuge: auf beiden Seiten dieselben Kanten
  const fuge = (seite: number) => schnittKanten(re.teile.filter((t) => rp.zellen[t.zelle].ijk[2] === seite), [[], [], rp.schnitte[2]]).map((k) => k.map((q) => q.join(",")).sort().join(" | ")).sort();
  assert.ok(fuge(0).length >= 96, `${fuge(0).length} Kanten`);
  assert.deepEqual(fuge(0), fuge(1));
  for (const t of re.teile) {
    const g = t.max.map((x, a) => x - t.min[a]);
    assert.ok(Math.abs(g[0] - 180) < 1e-3 && Math.abs(g[1] - 90) < 1e-3 && Math.abs(g[2] - 204) < 1e-3, g.join(" × "));
    // Drucklage: die Drehung liefert genau die angegebenen Maße, die kleinste Ausdehnung (Y, 90) steht nach oben
    const gedreht = gedrehtGroesse(t.netz, t.lage.drehung);
    gedreht.forEach((x, a) => assert.ok(Math.abs(x - t.lage.groesse[a]) < 1e-3, `Stück ${t.nr}: Drehung gibt ${gedreht.join(" × ")} statt ${t.lage.groesse.join(" × ")}`));
    assert.ok(Math.abs(t.lage.groesse[2] - 90) < 1e-3, `Stück ${t.nr}: Höhe ${t.lage.groesse[2]}`);
    assert.deepEqual(t.lage.unten.map(Math.abs), [0, 1, 0], "auf der Seite liegend (Y nach unten/oben)");
    assert.ok(t.lage.passt);
  }
  // druckfertig am Limit: 204 + Wand passt noch ins nutzbare Bett (die Stücke sind gleich – eines genügt)
  const t = re.teile[0];
  const r = druckfertigRechnen(t.netz, { innenEntfernen: false, dicke: 2.4, richtung: "aussen", aufloesung: 0, mindest: 1 });
  const vorher = gedrehtGroesse(t.netz, t.lage.drehung), nachher = gedrehtGroesse(r.netz, t.lage.drehung);
  for (let a = 0; a < 3; a++) {
    assert.ok(nachher[a] <= NUTZ[a] + 1e-6, `${nachher.map((x) => x.toFixed(2)).join(" × ")} mm passt nicht in ${NUTZ.join(" × ")}`);
    assert.ok(nachher[a] - vorher[a] <= ZUGABE, `um ${nachher[a] - vorher[a]} gewachsen`);
  }
  assert.ok(Math.max(...nachher) > 204, "die lange Seite ist mitgewachsen");
  console.log(`   Rinne: ${vorher.map((x) => x.toFixed(1)).join(" × ")} → ${nachher.map((x) => x.toFixed(1)).join(" × ")} mm`);
});

await test("11. Mehrere Zusammenhangsteile je Zelle: Rohr mit zwei Schnitten von Hand → die Mitte zerfällt in zwei Streifen", () => {
  const rohr = mantel(90, 100, 0, 2 * Math.PI, 96, 8);
  const rv = schaleVorbereiten(rohr, "Rohr");
  const rp = schalePlanen(rv, { bett: BETT, schnittart: "hand", schnitte: [[-50, 50], [], []] });
  assert.ok(rp.ok, rp.fehler.join(" · "));
  const re = schaleZerlegen(rv, rp);
  assert.deepEqual(re.fehler, []);
  assert.ok(re.flaeche.ok);
  const mitte = re.teile.filter((t) => rp.zellen[t.zelle].ijk[0] === 1);
  assert.equal(mitte.length, 2, "vorne und hinten je ein Streifen");
  assert.equal(re.teile.length, 4);
  for (const t of re.teile) assert.equal(pruefen(t.netz).teile, 1);
  assert.ok(mitte[0].max[1] < 0 !== mitte[1].max[1] < 0, "ein Streifen vorne, einer hinten");
});

await test("12. Wand 5: Zerlegung 3 × 3 × 1, druckfertigRechnen (5 mm) passt in Drucklage ins nutzbare Bett", () => {
  const p5 = schalePlanen(v, { bett: BETT, wand: 5 });
  assert.equal(p5.zugabe, 11);
  const e5 = schaleZerlegen(v, p5);
  assert.deepEqual(e5.fehler, []);
  assert.equal(e5.teile.length, 9);
  assert.ok(e5.flaeche.ok);
  // das Mittelstück (Kuppel, höchstes) und ein Eckstück
  const mitte = e5.teile.find((t) => p5.zellen[t.zelle].ijk[0] === 1 && p5.zellen[t.zelle].ijk[1] === 1)!;
  const ecke = e5.teile.find((t) => p5.zellen[t.zelle].ijk[0] === 0 && p5.zellen[t.zelle].ijk[1] === 0)!;
  for (const t of [mitte, ecke]) {
    const g = t.max.map((x, a) => x - t.min[a]);
    assert.ok(passtGedreht(g, p5.zelleMax), `Stück ${t.nr}: ${g.join(" × ")}`);
    const r = druckfertigRechnen(t.netz, { innenEntfernen: false, dicke: 5, richtung: "aussen", aufloesung: 0, mindest: 1 });
    const vorher = gedrehtGroesse(t.netz, t.lage.drehung), nachher = gedrehtGroesse(r.netz, t.lage.drehung);
    for (let a = 0; a < 3; a++) {
      assert.ok(nachher[a] <= NUTZ[a] + 1e-6, `Stück ${t.nr}: ${nachher.map((x) => x.toFixed(2)).join(" × ")} mm`);
      assert.ok(nachher[a] - vorher[a] <= p5.zugabe, `Stück ${t.nr}: um ${nachher[a] - vorher[a]} gewachsen`);
    }
    console.log(`   Stück ${t.nr}: ${vorher.map((x) => x.toFixed(1)).join(" × ")} → ${nachher.map((x) => x.toFixed(1)).join(" × ")} mm`);
  }
});

await test("13. Großes Netz: der Zuschnitt im Befehl läuft in Schritten – die Oberfläche bleibt bedienbar, Abbruch greift sofort", async () => {
  const gross = halbkugel(200, 600, 200); // 239 400 Dreiecke, Bett 80 → 147 Zellen
  const gv = schaleVorbereiten(gross, "Groß");
  const gp = schalePlanen(gv, { bett: [80, 80, 80] });
  let t0 = performance.now();
  const am = schaleZerlegen(gv, gp);
  const amStueck = performance.now() - t0;
  // in Schritten: dasselbe Ergebnis, mehrere Pausen; ein Abbruch in der ersten Pause beendet sofort
  let pausen = 0;
  const stw = await schaleZerlegenStueckweise(gv, gp, { pause: async () => void pausen++ });
  assert.ok(pausen >= Math.floor(gross.indizes.length / 3 / SCHALE_START.stueck), `${pausen} Pausen`);
  assert.equal(stw.teile.length, am.teile.length);
  assert.equal(stw.flaeche.teile, am.flaeche.teile);
  const ac = new AbortController();
  await assert.rejects(schaleZerlegenStueckweise(gv, gp, { signal: ac.signal, pause: async () => ac.abort() }), { name: "AbortError" });
  // im Befehl: die längste Sperre der Ereignisschleife bleibt deutlich unter dem Zuschnitt am Stück
  await rufen("projekt.neu", { verwerfen: true });
  const id = await netzAnlegen("Groß", gross.positionen, gross.indizes);
  let groesste = 0, letzte = performance.now();
  const uhr = setInterval(() => {
    const jetzt = performance.now();
    groesste = Math.max(groesste, jetzt - letzte);
    letzte = jetzt;
  }, 1);
  t0 = performance.now();
  try {
    const r = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: ["bettX=80", "bettY=80", "bettZ=80"], offenLassen: true });
    assert.equal(r.status, "wartet");
    assert.match(r.anforderung?.hinweis ?? "", /Offene Fläche: Raster 7 × 7 × 3/);
  } finally {
    clearInterval(uhr);
  }
  await rufen("befehl.abbrechen", {});
  console.log(`   Zuschnitt am Stück ${amStueck.toFixed(0)} ms, längste Sperre im Befehl ${groesste.toFixed(0)} ms (gesamt ${(performance.now() - t0).toFixed(0)} ms)`);
  assert.ok(groesste < 0.6 * amStueck, `Sperre ${groesste.toFixed(0)} ms bei ${amStueck.toFixed(0)} ms Zuschnitt`);
});

// Netz-Dienst mitschreiben: welche Anfragen der Befehl stellt (im Programm gehen sie an den Netz-Worker)
async function mitDienstProtokoll<T>(f: (arten: string[]) => Promise<T>): Promise<T> {
  const echt = netzDienst(), arten: string[] = [];
  netzDienstSetzen({ anfrage: (art, daten, o) => (arten.push(art), echt.anfrage(art, daten, o)) });
  try {
    return await f(arten);
  } finally {
    netzDienstSetzen(null);
  }
}
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));

await test("14. Befehl: Vorbereitung und Zuschnitt der offenen Fläche laufen über den Netz-Dienst (im Programm der Worker), Fortschritt in der Meldungszeile", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const id = await netzAnlegen("Schale", schale.positionen, schale.indizes);
  const texte: string[] = [];
  const aus = meldung.subscribe((m) => void (m?.text && texte.push(m.text)));
  try {
    await mitDienstProtokoll(async (arten) => {
      const r = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: ["bettX=220", "bettY=220", "bettZ=220"], offenLassen: true });
      assert.equal(r.status, "wartet");
      assert.match(r.anforderung?.hinweis ?? "", /Offene Fläche: Raster 2 × 2 × 1 · 4 Stücke/);
      assert.ok(arten.includes("schaleVorbereiten"), arten.join(", "));
      assert.ok(arten.includes("schaleZuschnitt"), arten.join(", "));
    });
  } finally {
    aus();
  }
  assert.ok(texte.some((t) => /^Zerlegen „Schale“: Fläche zuschneiden … \d+ %$/.test(t)), texte.join(" | "));
  assert.ok(texte.some((t) => /^Zerlegen „Schale“: Stücke sammeln … 100 %$/.test(t)), texte.join(" | "));
  assert.doesNotMatch(meldung.peek()?.text ?? "", /Fläche zuschneiden/, "der Fortschritt verschwindet nach der Rechnung");
  await rufen("befehl.abbrechen", {});
});

await test("15. Befehl: Abbruch (Fern) mitten im Zuschnitt greift sofort – das Teil bleibt, keine Gruppe, kein Fortschritt bleibt stehen", async () => {
  const gross = halbkugel(200, 600, 200);
  await rufen("projekt.neu", { verwerfen: true });
  const id = await netzAnlegen("Groß", gross.positionen, gross.indizes);
  const vorher = zustand.peek().szene;
  const gv = schaleVorbereiten(gross, "Groß");
  const t = performance.now();
  schaleZerlegen(gv, schalePlanen(gv, { bett: [80, 80, 80] }));
  const zuschnitt = performance.now() - t;
  const lauf = rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: ["bettX=80", "bettY=80", "bettZ=80"], offenLassen: true });
  // warten, bis der Zuschnitt sichtbar läuft (Fortschritt über 0 %)
  const ende = Date.now() + 60000;
  while (!/Fläche zuschneiden … [1-9]/.test(meldung.peek()?.text ?? "")) {
    if (Date.now() > ende) throw new Error(`kein Fortschritt (Meldung: ${meldung.peek()?.text ?? "–"})`);
    await schlaf(1);
  }
  const t0 = performance.now();
  await rufen("befehl.abbrechen", {});
  await assert.rejects(lauf, /abgebrochen \(Fernsteuerung\) – nichts geändert/);
  while (aktiv.peek()) await schlaf(1);
  const dauer = performance.now() - t0;
  console.log(`   Zuschnitt am Stück ${zuschnitt.toFixed(0)} ms, Abbruch griff nach ${dauer.toFixed(0)} ms`);
  assert.ok(dauer < Math.max(100, 0.5 * zuschnitt), `Abbruch nach ${dauer.toFixed(0)} ms`);
  const nachher = zustand.peek().szene;
  assert.equal(nachher.objekte.size, vorher.objekte.size);
  assert.ok(nachher.objekte.has(id));
  assert.equal(nachher.gruppen.length, vorher.gruppen.length);
  assert.doesNotMatch(meldung.peek()?.text ?? "", /Fläche zuschneiden/);
});

console.log(`\n${n} Tests grün`);
process.exit(0);
