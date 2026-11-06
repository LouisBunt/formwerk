// Bohrung in Netzkörper (F13 A8) – koerper.bohrung per Fern mit „@x,y,z|<netz-id>“. Sollwerte analytisch:
//   1. STL-Würfel 20 (x, y −10 … 10, z 0 … 20), M3 Durchgang normal (Ø 3,6) mittig durch → V = 8 000 − 64,8π
//      = 7 796,42 (rel. 2e-3), dicht, bleibt Netzkörper, ein Schritt
//   2. Senkkopf → Senkung vorhanden: V = 8 000 − π·rs²·20 − (Kegelstumpf(rk, rs, rk − rs) − π·rs²·(rk − rs))
//   3. Punkt daneben → abgelehnt; Kugel-Netz → „Fläche am Punkt nicht eben“
//   node scripts/netzbohrung-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { geschlossenheit } from "../src/analyse/netz.ts";
import { kernSetzen, rueckgaengig, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { meldung } from "../src/befehle/rahmen.ts";
import { lochMasse } from "../src/daten/normteile.ts";
import { startZugabe } from "../src/daten/startwerte.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { netzAnlegen } from "../src/netz/objekte.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { bohrungAnmelden } from "../src/werkzeuge/bohrung.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { abstandDreieck, netzNormale } from "../src/werkzeuge/netzbohrung.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
grundwerkzeugeAnmelden();
bohrungAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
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
const nahe = (a: number, b: number, rel: number) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${a} ≠ ${b} (rel ${rel})`);
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "netzbohrung-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
const befehl = async (id: string, antworten: string[]) => {
  meldung.value = null;
  try {
    return await rufen("befehl.ausfuehren", { id, antworten });
  } catch (e) {
    return { status: "fehler" as const, fehler: (e as Error).message };
  }
};

// Würfel 20 als Dreiecksliste (wie STL), x, y −10 … 10, z 0 … 20
const ECK = [[-10, -10, 0], [10, -10, 0], [10, 10, 0], [-10, 10, 0], [-10, -10, 20], [10, -10, 20], [10, 10, 20], [-10, 10, 20]];
const D = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
const wuerfel = () => netzAnlegen("Würfel", new Float32Array(D.flatMap((t) => t.flatMap((i) => ECK[i]))));
const netzVon = (id: string) => zustand.peek().szene.objekte.get(id) as Extract<SzObjekt, { art: "netz" }>;
function volumen(id: string): number {
  const o = netzVon(id);
  const q = o.netz.positionen, ix = o.netz.indizes;
  let v = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => [q[3 * ix[t + j]], q[3 * ix[t + j] + 1], q[3 * ix[t + j] + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}
const ZUGABE = startZugabe();
const kegelstumpf = (R: number, r: number, h: number) => ((Math.PI * h) / 3) * (R * R + R * r + r * r);

await test("Reine Helfer: Abstand Punkt–Dreieck, Normale am Punkt (Würfel oben: (0,0,1), eben)", () => {
  assert.equal(abstandDreieck([0, 0, 1], [0, 0, 0], [1, 0, 0], [0, 1, 0]), 1);
  assert.equal(abstandDreieck([2, 0, 0], [0, 0, 0], [1, 0, 0], [0, 1, 0]), 1);
  const q = new Float32Array(D.flatMap((t) => t.flatMap((i) => ECK[i])));
  const r = netzNormale({ positionen: q, indizes: Uint32Array.from({ length: 36 }, (_, i) => i) }, [0, 0, 20], 1.8)!;
  assert.deepEqual(r.normale, [0, 0, 1]);
  assert.equal(r.eben, true);
});

await test("1. Netz-Würfel 20, M3 Durchgang (Ø 3,6) mittig durch → V = 8 000 − 64,8π (rel. 2e-3), dicht, Netzkörper, ein Schritt", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const id = await wuerfel();
  const vorher = zustand.peek().szene;
  const r = await befehl("koerper.bohrung", ["groesse=M3", "typ=durchgang", "passung=normal", "tropfen=auto", `@0,0,20|${id}`, "fertig"]);
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  assert.deepEqual((r as BefehlErgebnis).geaendert, [id]);
  const o = netzVon(id);
  assert.equal(o.art, "netz", "bleibt Netzkörper");
  const d = lochMasse("M3", "durchgang", { passung: "normal" }, ZUGABE).schaft.d;
  assert.ok(Math.abs(d - 3.6) < 1e-12);
  nahe(volumen(id), 8000 - 64.8 * Math.PI, 2e-3);
  assert.equal(geschlossenheit(o.netz.positionen, o.netz.indizes).offeneKanten, 0, "dicht");
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher, "ein Schritt");
});

await test("2. Senkkopf M3 → Senkung vorhanden (Volumen analytisch, rel. 2e-3)", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const id = await wuerfel();
  const r = await befehl("koerper.bohrung", ["groesse=M3", "typ=senkkopf", "passung=normal", "seite=hier", "mutter=ohne", "tropfen=auto", `@0,0,20|${id}`, "fertig"]);
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  const m = lochMasse("M3", "senkkopf", { passung: "normal" }, ZUGABE);
  const [rs, rk] = [m.schaft.d / 2, m.kopf!.d / 2];
  const h = rk - rs;
  nahe(volumen(id), 8000 - Math.PI * rs * rs * 20 - (kegelstumpf(rk, rs, h) - Math.PI * rs * rs * h), 2e-3);
});

await test("3. Punkt daneben → abgelehnt; Kugel-Netz → „Fläche am Punkt nicht eben“", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const id = await wuerfel();
  const r = await befehl("koerper.bohrung", ["groesse=M3", "typ=durchgang", `@30,0,20|${id}`, "fertig"]);
  assert.notEqual(r.status, "fertig");
  assert.match(JSON.stringify(r), /Daneben/);
  // UV-Kugel r 10 (32 × 16)
  const aus: number[] = [];
  const P = (i: number, j: number) => {
    const u = (i / 32) * 2 * Math.PI, v = (j / 16) * Math.PI;
    return [10 * Math.sin(v) * Math.cos(u), 10 * Math.sin(v) * Math.sin(u), 10 + 10 * Math.cos(v)];
  };
  for (let j = 0; j < 16; j++)
    for (let i = 0; i < 32; i++) {
      const [a, b, c, d] = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)];
      if (j > 0) aus.push(...a, ...d, ...b);
      if (j < 15) aus.push(...b, ...d, ...c);
    }
  const kugel = await netzAnlegen("Kugel", new Float32Array(aus));
  const p = P(5, 5);
  const k = await befehl("koerper.bohrung", ["groesse=M3", "typ=durchgang", `@${p.map((x) => x.toFixed(6)).join(",")}|${kugel}`, "fertig"]);
  assert.notEqual(k.status, "fertig");
  assert.match(JSON.stringify(k), /Fläche am Punkt nicht eben/);
});

console.log(`\nAlle ${n} Netz-Bohrungs-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
