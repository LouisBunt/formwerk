// Zeitbudgets für das Anzeige-Netz gelochter Körper: ein gelochter Zylindermantel („306 Löcher“) und ebene Lochplatten
// (100 bis 800 Löcher). Gemessen wird nur `tessellieren` mit „anzeige“ (das Netz, das die Oberfläche zeichnet), je Fall
// die wirksame Dauer min(Wand, Rechenzeit) wie scripts/zeitbudget.ts, dazu Dreiecke und die Wachstumsrate (Steigung von
// log t über log n). Die Grenzen wachsen mit Last und FORMWERK_ZEITFAKTOR (dauerGrenze). Wer sie überschreitet, ist rot.
//
// Mantel: der Fall aus plugins/deko (VORONOI_ZYLINDER_MAX): Voronoi-Durchbrüche in einer Zylinderwand Ø 200 × 250
// (Wand 1,6 mm, Steg 1,2 mm), gebaut wie im Plugin – je Loch ein radiales Prisma (lochPrisma, angeglichen über
// werkzeugBauen), alle in EINEM abziehen. Budget: höchstens BUDGET_MS für n = 306.
// Die Zeit lag im Vernetzer von OpenCascade (BRepMesh auf der einen großen Mantelfläche mit hunderten Lochrändern, sie
// wuchs etwa mit n³: 306 Löcher brauchten 31 s im WASM-Kern und 20 s nativ). Beide Kerne teilen solche Flächen jetzt nur
// zum Vernetzen in Sektoren (wasmkern.ts geteiltVernetzen, native/src/fwkern/inspect.cpp splitForMesh).
//
// Platte: 5 mm dick, Löcher Ø 4 im Raster 8 mm, alle Löcher als Zylinder in EINEM abziehen. Eine ebene Fläche mit n
// Lochrändern vernetzt BRepMesh in etwa n^1,5 (400 Löcher 5 bis 6 s, 800 Löcher 15 bis 18 s). Ab 120 Rändern teilen
// beide Kerne solche Flächen nur zum Vernetzen in Kacheln. Geprüft wird je Platte, dass das
// Netz nichts verliert (Dreiecke je Loch, wasserdicht, ein Bereich je Fläche mit dem Flächeninhalt aus info, Normalen der
// ebenen Flächen, Kantenbild wie info ohne Teilungskanten), dazu die Zeit bei 400 und 800 Löchern, das Wachstum
// zwischen 200 und 800 und die Grenzfälle: Ränder auf jeder Schnittlinie (dichtes Versatzraster ohne Lücken), Löcher
// dicht am Plattenrand, runde Scheibe, schräg im Raum liegende Platte, Sacklöcher, wenige Löcher unter der Schwelle
// (Netz unverändert, nicht langsamer).
// Im WASM-Kern zusätzlich am Wert, unabhängig von der Last: die Teilungsebenen selbst (teilungsEbenen) – beim Mantel
// Zahl der Sektoren und Lage zur Naht, bei den Platten Zahl und Richtung der Kachelschnitte, unter der Schwelle keine.
//   node scripts/loecher-budget-test.ts                → WASM, alle Fälle
//   node scripts/loecher-budget-test.ts --kern=nativ   → fwkern (FW_ADDON_PATH)
//   … --fall=mantel | platte | grenzfaelle             → nur diese Gruppe (Vorgabe: alle)
//   … --n=50,100,200,306                               → Lochzahlen des Mantels (Vorgabe); das Budget gilt für 306 –
//                                                         verfehlt die Mustersuche dort die Zielgröße (±2 %), Exit 1
//   … --hoechstens=N                                    → höchstens N Löcher je Muster (Vorgabe 4 · n); Gegenprobe:
//                                                         --n=306 --hoechstens=299 verfehlt 306 und endet mit Exit 1
//   … --platten=100,200,400,800                         → Lochzahlen der Platten (Vorgabe)
import assert from "node:assert/strict";
import { geschlossenheit } from "../src/analyse/netz.ts";
import type { Handle, Info, KernV2, Matrix4, Netz, Vec3 } from "../src/kern2/protokoll.ts";
import { werkzeugBauen } from "../src/werkzeuge/werkzeugbau.ts";
import { dauerGrenze, dauerText, uhrStarten, wirksam } from "./zeitbudget.ts";

export const BUDGET_MS = 5000; // Anzeige-Netz des Mantels mit 306 Löchern
// Anzeige-Netz der Lochplatten (wirksame Dauer vor dauerGrenze). Ohne Teilung: 400 Löcher 5,3 s, 800 Löcher 15,3 s,
// 400 Sacklöcher 3,6 s (Rechenzeit unter Load 28 bis 34); geteilt 2,1 s, 3,2 s und 1,6 s.
export const PLATTE_BUDGET_MS: Record<number, number> = { 400: 2500, 800: 5000 };
export const SACK_BUDGET_MS = 2000; // 400 Sacklöcher
export const PLATTE_WACHSTUM_MAX = 1.2; // Steigung von log t über log n zwischen 200 und 800 Löchern (ohne Teilung 1,5)
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const kernArt = arg("kern") ?? "wasm";
const FALL = arg("fall");
const LOCHZAHLEN = (arg("n") ?? "50,100,200,306").split(",").map(Number);
const HOECHSTENS = arg("hoechstens") === undefined ? undefined : Number(arg("hoechstens"));
const PLATTEN = (arg("platten") ?? "100,200,400,800").split(",").map(Number);
// Beide Kerne teilen ebene Flächen mit vielen Rändern zum Vernetzen in Kacheln: die Zeitgrenzen der Platten gelten
// für beide (der Schalter bleibt für einen Kern, der das noch nicht kann)
const PLATTE_ZEIT_NOCH_NICHT = false;

// Text einer Ausnahme; im WASM-Kern auch die einer OpenCascade-Ausnahme (sonst nur „[object WebAssembly.Exception]“)
let ausnahme = (e: unknown) => (e instanceof Error ? e.message : String(e));
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  const oc = await (await import("replicad-opencascadejs")).default({ print: () => {} });
  setOC(oc);
  const wasm = await import("../src/kern2/wasm/wasmkern.ts");
  ausnahme = (e) => wasm.ausnahmeText(oc, e);
  return new wasm.WasmKern();
}
const k = await kernLaden();
const fehlschlaege: string[] = [];
const uebersprungen: string[] = [];
function pruefe(bedingung: boolean, text: string) {
  if (bedingung) return;
  fehlschlaege.push(text);
  console.log(`  ✗ ${text}`);
}
const steigung = (a: { n: number; ms: number }, b: { n: number; ms: number }) => Math.log(b.ms / a.ms) / Math.log(b.n / a.n);
// Teilungsebenen, mit denen der WASM-Kern einen Körper zum Vernetzen teilt (teilungsEbenen): am Wert geprüft, unabhängig
// von Last und Zeit. fwkern gibt seine Ebenen nicht heraus – dort entfällt diese Prüfung.
type Schnitt = { punkt: Vec3; normale: Vec3 };
let ohneEbenenGemeldet = false;
function teilungsEbenen(name: string, h: Handle): Schnitt[] | undefined {
  const f = (k as { teilungsEbenen?(h: Handle): Schnitt[] }).teilungsEbenen;
  if (!f) {
    pruefe(kernArt !== "wasm", `${name}: der WASM-Kern gibt seine Teilungsebenen nicht heraus (teilungsEbenen fehlt)`);
    if (kernArt !== "wasm" && !ohneEbenenGemeldet) console.log(`  – Teilungsebenen: Kern ${kernArt} gibt sie nicht heraus, nur im WASM-Kern geprüft`);
    ohneEbenenGemeldet = true;
    return undefined;
  }
  try {
    return f.call(k, h);
  } catch (e) {
    pruefe(false, `${name}: Teilungsebenen nicht berechenbar (${ausnahme(e)})`);
    return undefined;
  }
}

// ── Mantel ──────────────────────────────────────────────────────────────────────────────────────────────────────
async function mantel() {
  // Das Plugin (eine Datei ohne Importe) für seine reinen Funktionen
  type Gruppe = { profil: [number, number][]; kopien: [number, number][]; rho0: number; laenge: number };
  const DEKO = (await import("../plugins/deko/plugin.js" as string)) as {
    drehWand(form: string, rn: number, rw: number, H: number, w: number): unknown;
    musterRund(wand: unknown, za: number, zb: number, art: string, zelle: number, steg: number, seed: number, max: number): { gruppen: Gruppe[]; anzahl: number; volumen: number };
    lochPrisma(g: Gruppe): Parameters<typeof werkzeugBauen>[1];
  };
  const R = 100, H = 250, W = 1.6, STEG = 1.2, ZA = 5, ZB = H - 5, SEED = 7;
  const wand = DEKO.drehWand("zylinder", R, R, H, W);
  // Zelle zu einer Lochzahl: Voronoi-Zellen haben im Mittel die Fläche (√3/2)·Zelle², das Band 2π·R·(zb − za); danach
  // zwei Sekanten-Schritte, weil am Bandrand Zellen wegfallen
  function muster(n: number) {
    const zelle0 = Math.sqrt((2 * Math.PI * R * (ZB - ZA)) / ((Math.sqrt(3) / 2) * n));
    const max = HOECHSTENS ?? 4 * n;
    let z = zelle0, m = DEKO.musterRund(wand, ZA, ZB, "voronoi", z, STEG, SEED, max);
    for (let i = 0; i < 4 && Math.abs(m.anzahl - n) > 0.02 * n; i++) {
      z *= Math.sqrt(m.anzahl / n);
      m = DEKO.musterRund(wand, ZA, ZB, "voronoi", z, STEG, SEED, max);
    }
    return { zelle: z, ...m };
  }

  // Sektoren: ab 80 Rändern je Mantelfläche (jedes Loch ist ein Rand auf Außen- und Innenmantel) min(16, 2·⌈n/40⌉),
  // also halb so viele Ebenen durch die Achse, jede um einen halben Sektor gegen die Naht gedreht (dort liegt die gerade
  // Kante des Außenmantels) – nie durch die Naht, sonst schnitte eine Ebene längs der Nahtkante
  function sektorenPruefen(name: string, n: number, info: Info, ebenen: Schnitt[]) {
    const s = n < 80 ? 0 : Math.min(16, 2 * Math.ceil(n / 40));
    if (ebenen.length !== s / 2) return pruefe(false, `${name}: ${ebenen.length} Teilungsebenen statt ${s / 2} (${s} Sektoren bei ${n} Rändern je Mantelfläche)`);
    if (s === 0) return;
    const naht = info.kanten.find((e) => e.typ === "linie" && [e.a, e.b].every((p) => Math.abs(Math.hypot(p[0], p[1]) - R) < 1e-6));
    if (!naht) return pruefe(false, `${name}: Nahtkante des Außenmantels nicht gefunden`);
    const theta = Math.atan2(naht.a[1], naht.a[0]), schritt = (2 * Math.PI) / s;
    const sektor = new Set<number>();
    for (const { punkt, normale: [nx, ny, nz] } of ebenen) {
      if (Math.abs(nz) > 1e-9 || Math.abs(nx * punkt[0] + ny * punkt[1]) > 1e-6) return pruefe(false, `${name}: Teilungsebene geht nicht durch die Achse`);
      // Richtung in der Ebene (Normale × z) gegen die Naht, in Sektoren: ½, 1½, 2½ … (eine Ebene deckt φ und φ + π)
      const lage = (Math.atan2(-nx, ny) - theta) / schritt - 0.5, ganz = Math.round(lage);
      if (Math.abs(lage - ganz) > 1e-6) return pruefe(false, `${name}: Teilungsebene ${(lage + 0.5).toFixed(3)} Sektoren neben der Naht statt um einen halben Sektor versetzt`);
      sektor.add((((ganz % (s / 2)) + s / 2) % (s / 2)));
    }
    pruefe(sektor.size === s / 2, `${name}: Teilungsebenen doppelt (${sektor.size} verschiedene von ${s / 2})`);
  }

  console.log(`Mantel – Kern ${kernArt}, Wand Ø ${2 * R} × ${H}, Lochzahlen ${LOCHZAHLEN.join(", ")}, Budget ${BUDGET_MS} ms für 306 (anzeige)`);
  const zeilen: { n: number; ms: number; text: string }[] = [];
  for (const soll of LOCHZAHLEN) {
    const m = muster(soll);
    // der angeforderte 306-Fall trägt das Budget: verfehlt die Suche ihn, entfiele es still – Fehler vor dem langen Bau
    if (soll === 306 && Math.abs(m.anzahl - 306) > 0.02 * 306) assert.fail(`Mustersuche verfehlt 306 Löcher (±2 %): ${m.anzahl} (Zelle ${m.zelle.toFixed(2)} mm) – Budget nicht prüfbar`);
    const eigene: Handle[] = [];
    const zylinder = async (r: number, z0: number, h: number) => (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, z0], achse: [0, 0, 1], radius: r, hoehe: h } })).koerper;
    const aussen = await zylinder(R, 0, H), innen = await zylinder(R - W, -1, H + 2);
    const rohr = (await k.anfrage("boolean", { art: "abziehen", ziel: aussen, werkzeuge: [innen] })).koerper;
    eigene.push(aussen, innen, rohr);
    const ws: Handle[] = [];
    for (const g of m.gruppen) for (const kopie of g.kopien) ws.push((await werkzeugBauen(k, DEKO.lochPrisma({ ...g, kopien: [kopie] }))).handle);
    eigene.push(...ws);
    const tBau = performance.now();
    const koerper = (await k.anfrage("boolean", { art: "abziehen", ziel: rohr, werkzeuge: ws })).koerper;
    const bauMs = performance.now() - tBau;
    eigene.push(koerper);
    const info = await k.anfrage("info", { handle: koerper });
    assert.ok(info.gueltig && info.koerper === 1, `n = ${m.anzahl}: kein gültiger Körper`);
    const vSoll = Math.PI * (R * R - (R - W) ** 2) * H - m.volumen;
    assert.ok(Math.abs(info.volumen - vSoll) <= 2e-6 * vSoll, `n = ${m.anzahl}: Volumen ${info.volumen} statt ${vSoll} – Löcher fehlen`);
    const uhr = uhrStarten();
    const netz = await k.anfrage("tessellieren", { handle: koerper, qualitaet: "anzeige" });
    const d = uhr();
    const dreiecke = netz.indizes.length / 3;
    zeilen.push({ n: m.anzahl, ms: wirksam(d), text: `n = ${String(m.anzahl).padStart(3)} (Zelle ${m.zelle.toFixed(2)} mm): Netz ${dauerText(d)}, ${dreiecke} Dreiecke, ${info.flaechen.length} Flächen; Bau ${(bauMs / 1000).toFixed(1)} s` });
    console.log(`  ${zeilen.at(-1)!.text}`);
    const ebenen = teilungsEbenen(`Mantel n = ${m.anzahl}`, koerper);
    if (ebenen) {
      const vorher = fehlschlaege.length;
      sektorenPruefen(`Mantel n = ${m.anzahl}`, m.anzahl, info, ebenen);
      if (fehlschlaege.length === vorher) console.log(ebenen.length ? `    ✓ ${ebenen.length} Teilungsebenen durch die Achse, je um einen halben Sektor gegen die Naht versetzt` : "    ✓ keine Teilungsebenen (unter der Schwelle)");
    }
    await k.anfrage("freigeben", { handles: eigene });
  }
  if (zeilen.length > 1) {
    const schritte = zeilen.slice(1).map((z, i) => `${zeilen[i].n}→${z.n}: n^${steigung(zeilen[i], z).toFixed(2)}`);
    console.log(`  Wachstum: n^${steigung(zeilen[0], zeilen.at(-1)!).toFixed(2)} gesamt (${schritte.join(", ")})`);
  }
  const gross = zeilen.find((z) => Math.abs(z.n - 306) <= 0.02 * 306);
  if (!gross) {
    console.log("  (306 Löcher nicht angefordert – kein Budget geprüft)");
    return;
  }
  const grenze = dauerGrenze(BUDGET_MS);
  if (gross.ms <= grenze) console.log(`✓ Anzeige-Netz des Mantels mit ${gross.n} Löchern ${gross.ms.toFixed(0)} ms ≤ ${grenze.toFixed(0)} ms (Kern ${kernArt})`);
  else pruefe(false, `Anzeige-Netz des Mantels mit ${gross.n} Löchern ${gross.ms.toFixed(0)} ms > ${grenze.toFixed(0)} ms (Kern ${kernArt})`);
}

// ── Platten ─────────────────────────────────────────────────────────────────────────────────────────────────────
const TEILUNG = 8, LOCH_R = 2, DICKE = 5;
interface PlattenDef {
  name: string;
  nx: number; // Löcher je Zeile
  ny: number; // Zeilen
  zeilenTeilung?: number; // Abstand der Zeilen (Vorgabe TEILUNG)
  versatz?: boolean; // jede zweite Zeile um eine halbe Teilung versetzt
  rand?: number; // Abstand der äußeren Lochmitten vom Plattenrand (Vorgabe TEILUNG / 2)
  sack?: number; // Sacklöcher dieser Tiefe statt Durchgangslöchern
  scheibe?: boolean; // runde Scheibe um das Raster, Löcher nur im Innern
  matrix?: Matrix4; // danach so in den Raum gestellt (einbacken)
}
// Drehung um eine schiefe Achse und Verschiebung (spaltenweise wie Matrix4)
function schraeg(achse: Vec3, grad: number, t: Vec3): Matrix4 {
  const l = Math.hypot(...achse), [x, y, z] = achse.map((v) => v / l), w = (grad * Math.PI) / 180, c = Math.cos(w), s = Math.sin(w), C = 1 - c;
  const R = [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C],
  ];
  return [R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, t[0], t[1], t[2], 1];
}

async function platteBauen(p: PlattenDef) {
  const zt = p.zeilenTeilung ?? TEILUNG, rand = p.rand ?? TEILUNG / 2;
  const breite = 2 * rand + (p.nx - 1) * TEILUNG + (p.versatz ? TEILUNG / 2 : 0), hoehe = 2 * rand + (p.ny - 1) * zt;
  const eigene: Handle[] = [];
  let grundVolumen: number, grund: Handle;
  let mitten: [number, number][] = [];
  for (let j = 0; j < p.ny; j++) for (let i = 0; i < p.nx; i++) mitten.push([rand + i * TEILUNG + (p.versatz && j % 2 ? TEILUNG / 2 : 0), rand + j * zt]);
  if (p.scheibe) {
    const R = Math.min(breite, hoehe) / 2;
    grund = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [breite / 2, hoehe / 2, 0], achse: [0, 0, 1], radius: R, hoehe: DICKE } })).koerper;
    grundVolumen = Math.PI * R * R * DICKE;
    // nur Löcher, die mindestens 0,5 mm Steg zum Scheibenrand lassen
    mitten = mitten.filter(([x, y]) => Math.hypot(x - breite / 2, y - hoehe / 2) <= R - LOCH_R - 0.5);
  } else {
    grund = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [breite, hoehe, DICKE] } })).koerper;
    grundVolumen = breite * hoehe * DICKE;
  }
  eigene.push(grund);
  const tiefe = p.sack ?? DICKE;
  const ws: Handle[] = [];
  for (const [x, y] of mitten) ws.push((await k.anfrage("primitiv", { def: { art: "zylinder", basis: [x, y, p.sack ? DICKE - p.sack : -1], achse: [0, 0, 1], radius: LOCH_R, hoehe: p.sack ? p.sack + 1 : DICKE + 2 } })).koerper);
  eigene.push(...ws);
  let koerper = (await k.anfrage("boolean", { art: "abziehen", ziel: grund, werkzeuge: ws })).koerper;
  eigene.push(koerper);
  if (p.matrix) {
    koerper = (await k.anfrage("einbacken", { handle: koerper, matrix: p.matrix })).handle;
    eigene.push(koerper);
  }
  // Ausdehnung der ebenen Flächen längs ihrer Kanten (Scheibe: ihr Durchmesser)
  const ausdehnung: [number, number] = p.scheibe ? [Math.min(breite, hoehe), Math.min(breite, hoehe)] : [breite, hoehe];
  return { koerper, eigene, n: mitten.length, ausdehnung, vSoll: grundVolumen - mitten.length * Math.PI * LOCH_R * LOCH_R * tiefe };
}

// Kacheln: ab 120 Rändern je ebener Fläche etwa n/25 Kacheln, gx : gy wie Breite : Höhe (gx = round(√(k·b/h)),
// gy = round(k/gx), je 1 … 16), also höchstens gx − 1 bzw. gy − 1 Ebenen senkrecht zur Platte in Richtung ihrer Kanten
// (bei der schrägen Platte mitgedreht); unter 120 Rändern keine. `genau`: regelmäßiges Raster, jeder Schnitt findet
// seine Lücke. Welche Kante die erste Richtung der Fläche ist, legt OpenCascade fest – beide Zuordnungen gelten.
function kachelnPruefen(p: PlattenDef, n: number, [b, h]: [number, number], ebenen: Schnitt[], genau: boolean) {
  const m = p.matrix ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const X: Vec3 = [m[0], m[1], m[2]], Y: Vec3 = [m[4], m[5], m[6]], Z: Vec3 = [m[8], m[9], m[10]];
  const skalar = (u: Vec3, v: Vec3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  if (n < 120) return pruefe(ebenen.length === 0, `${p.name}: ${ebenen.length} Teilungsebenen, unter 120 Rändern je Fläche keine`);
  let gx = 0, gy = 0;
  for (const { normale } of ebenen) {
    if (Math.abs(skalar(normale, Z)) > 1e-9) return pruefe(false, `${p.name}: Teilungsebene steht nicht senkrecht zur Platte`);
    if (Math.abs(Math.abs(skalar(normale, X)) - 1) < 1e-9) gx++;
    else if (Math.abs(Math.abs(skalar(normale, Y)) - 1) < 1e-9) gy++;
    else return pruefe(false, `${p.name}: Teilungsebene liegt nicht parallel zu einer Plattenkante`);
  }
  const begrenzt = (x: number) => Math.min(16, Math.max(1, Math.round(x)));
  const kacheln = n / 25, ux = begrenzt(Math.sqrt((kacheln * b) / h)), uy = begrenzt(Math.sqrt((kacheln * h) / b));
  const erwartet: [number, number][] = [[ux - 1, begrenzt(kacheln / ux) - 1], [begrenzt(kacheln / uy) - 1, uy - 1]];
  const passt = erwartet.some(([ex, ey]) => (genau ? gx === ex && gy === ey : gx <= ex && gy <= ey && gx + gy >= 1));
  pruefe(passt, `${p.name}: ${gx} + ${gy} Teilungsebenen längs der Kanten, erwartet ${erwartet.map(([ex, ey]) => `${genau ? "" : "≤ "}${ex} + ${ey}`).join(" oder ")}`);
}

// Kürzer als die Kante darf ihr Zug nur um die Sehnen sein: bei einem Kreis mit Radius r und Sehnenfehler d überspannt
// jedes Stück höchstens den Winkel 2·acos(1 − d/r), sein Anteil am Bogen ist dann sin(t)/t mit t = acos(1 − d/r)
function sehnenAnteil(r: number | undefined, d: number): number {
  if (!r) return 0.995;
  const t = Math.acos(Math.max(-1, 1 - d / r));
  return t > 0 ? Math.sin(t) / t : 1;
}
// Netz ohne Verlust gegenüber dem Körper: Ergebnis der Prüfungen als Liste von Fehlern
function netzPruefen(name: string, info: Info, netz: Netz, sack: boolean, n: number) {
  const vorher = fehlschlaege.length;
  const p = netz.positionen, ix = netz.indizes;
  const tags = (xs: { tag: number }[]) => xs.map((x) => x.tag).sort((a, b) => a - b).join(",");
  pruefe(tags(netz.flaechen) === tags(info.flaechen), `${name}: nicht genau ein Bereich je Fläche (${netz.flaechen.length} Bereiche, ${info.flaechen.length} Flächen)`);
  let ende = 0;
  for (const f of [...netz.flaechen].sort((a, b) => a.start - b.start)) {
    if (f.start !== ende || f.anzahl <= 0 || f.anzahl % 3 !== 0) {
      pruefe(false, `${name}: Bereich der Fläche ${f.tag} (${f.start}+${f.anzahl}) liegt nicht lückenlos hinter dem vorigen (${ende})`);
      break;
    }
    ende += f.anzahl;
  }
  pruefe(ende === ix.length, `${name}: Bereiche decken ${ende} von ${ix.length} Indizes`);
  // Flächeninhalt je Bereich wie in info (ebene Flächen 0,5 %, die Lochwände sind Vielecke: 2 %), Normalen der ebenen
  // Flächen wie die Fläche (auch die Orientierung)
  const fi = new Map(info.flaechen.map((f) => [f.tag, f]));
  let schlecht = 0, verdreht = 0;
  for (const f of netz.flaechen) {
    const soll = fi.get(f.tag);
    if (!soll) continue;
    let a = 0;
    for (let t = f.start; t < f.start + f.anzahl; t += 3) {
      const [q0, q1, q2] = [0, 1, 2].map((e) => [p[3 * ix[t + e]], p[3 * ix[t + e] + 1], p[3 * ix[t + e] + 2]]);
      const u = [q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]], w = [q2[0] - q0[0], q2[1] - q0[1], q2[2] - q0[2]];
      const nv = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const l = Math.hypot(nv[0], nv[1], nv[2]);
      a += l / 2;
      if (soll.ebene && l > 1e-6 && (nv[0] * soll.ebene.normale[0] + nv[1] * soll.ebene.normale[1] + nv[2] * soll.ebene.normale[2]) / l < 0.999) verdreht++;
    }
    if (Math.abs(a / soll.flaeche - 1) > (soll.typ === "eben" ? 0.005 : 0.02)) {
      if (schlecht++ < 3) pruefe(false, `${name}: Bereich der Fläche ${f.tag} (${soll.typ}) hat ${a.toFixed(2)} mm² statt ${soll.flaeche.toFixed(2)}`);
    }
  }
  pruefe(verdreht === 0, `${name}: ${verdreht} Dreiecke ebener Flächen liegen schief oder verkehrt herum`);
  const g = geschlossenheit(p, ix);
  const euler = sack ? 2 : 2 - 2 * n;
  pruefe(g.offeneKanten === 0 && g.falschOrientiert === 0 && g.euler === euler, `${name}: nicht wasserdicht (offen ${g.offeneKanten}, falsch orientiert ${g.falschOrientiert}, Euler ${g.euler} statt ${euler})`);
  // Kantenbild: dieselben Kanten wie info (keine Teilungskanten, keine fehlt), jede als ein Zug von Ende zu Ende mit
  // ihrer Länge (abzüglich der Sehnen, siehe sehnenAnteil) – eine geteilte, aber nicht wieder verkettete Kante fiele an
  // Länge oder Enden auf
  pruefe(tags(netz.kanten) === tags(info.kanten), `${name}: Kantenbild hat ${netz.kanten.length} Kanten, info ${info.kanten.length}`);
  const ki = new Map(info.kanten.map((e) => [e.tag, e]));
  let falscheKanten = 0;
  for (const e of netz.kanten) {
    const soll = ki.get(e.tag);
    if (!soll) continue;
    const q = e.punkte, m = q.length - 3;
    let l = 0;
    for (let i = 3; i < q.length; i += 3) l += Math.hypot(q[i] - q[i - 3], q[i + 1] - q[i - 2], q[i + 2] - q[i - 1]);
    const bei = (i: number, v: Vec3) => Math.hypot(q[i] - v[0], q[i + 1] - v[1], q[i + 2] - v[2]) < 1e-3;
    const enden = (bei(0, soll.a) && bei(m, soll.b)) || (bei(0, soll.b) && bei(m, soll.a));
    if (!enden || l < soll.laenge * (sehnenAnteil(soll.kreis?.radius, netz.toleranz) - 0.005) || l > soll.laenge * 1.005) {
      if (falscheKanten++ < 3) pruefe(false, `${name}: Kante ${e.tag} (${soll.typ}) im Kantenbild ${l.toFixed(3)} mm statt ${soll.laenge.toFixed(3)}, Enden ${enden ? "richtig" : "falsch"}`);
    }
  }
  return fehlschlaege.length === vorher;
}

const zeiten = new Map<string, { n: number; ms: number }>();
async function plattePruefen(p: PlattenDef, o: { formel?: "genau" | "ungefaehr"; kacheln?: "genau" } = {}) {
  const b = await platteBauen(p);
  const info = await k.anfrage("info", { handle: b.koerper });
  pruefe(info.gueltig && info.koerper === 1, `${p.name}: kein gültiger Körper`);
  pruefe(Math.abs(info.volumen - b.vSoll) <= 1e-6 * b.vSoll, `${p.name}: Volumen ${info.volumen} statt ${b.vSoll} – Löcher fehlen`);
  const uhr = uhrStarten();
  const netz = await k.anfrage("tessellieren", { handle: b.koerper, qualitaet: "anzeige" });
  const d = uhr();
  const dreiecke = netz.indizes.length / 3;
  zeiten.set(p.name, { n: b.n, ms: wirksam(d) });
  console.log(`  ${p.name} (${b.n} Löcher): Netz ${dauerText(d)}, ${dreiecke} Dreiecke, ${info.flaechen.length} Flächen`);
  const ebenen = teilungsEbenen(p.name, b.koerper);
  if (ebenen) {
    const vorher = fehlschlaege.length;
    kachelnPruefen(p, b.n, b.ausdehnung, ebenen, o.kacheln === "genau");
    if (fehlschlaege.length === vorher) console.log(ebenen.length ? `    ✓ ${ebenen.length} Teilungsebenen senkrecht zur Platte, parallel zu ihren Kanten` : "    ✓ keine Teilungsebenen (unter der Schwelle)");
  }
  const gut = netzPruefen(p.name, info, netz, p.sack !== undefined, b.n);
  // Dreiecke je Loch: ungeteilt vernetzt hat die Platte mit Durchgangslöchern genau 244 Dreiecke je Loch (2 × 2 × 30 an
  // den Lochrändern, 2 × 30 in der Lochwand, 4 für die Ecken der Ränder) und 12 für die Außenseiten; die Teilung legt nur
  // an den Schnittlinien wenige zu
  const formel = 244 * b.n + 12;
  if (o.formel === "genau") pruefe(dreiecke === formel, `${p.name}: ${dreiecke} Dreiecke statt ${formel} – unter der Schwelle muss das Netz unverändert bleiben`);
  if (o.formel === "ungefaehr") pruefe(Math.abs(dreiecke / formel - 1) <= 0.02, `${p.name}: ${dreiecke} Dreiecke, ungeteilt wären es ${formel} (±2 %)`);
  if (gut) console.log(`    ✓ wasserdicht, ein Bereich je Fläche wie info, Kantenbild wie info`);
  await k.anfrage("freigeben", { handles: b.eigene });
  return zeiten.get(p.name)!;
}
function zeitGrenzePruefen(was: string, ms: number, budget: number) {
  const grenze = dauerGrenze(budget);
  if (PLATTE_ZEIT_NOCH_NICHT) {
    uebersprungen.push(`${was}: ${ms.toFixed(0)} ms (Grenze ${grenze.toFixed(0)} ms)`);
    console.log(`  – noch nicht (Kern ${kernArt}): ${was} ${ms.toFixed(0)} ms, Grenze ${grenze.toFixed(0)} ms`);
  } else if (ms <= grenze) console.log(`✓ ${was} ${ms.toFixed(0)} ms ≤ ${grenze.toFixed(0)} ms (Kern ${kernArt})`);
  else pruefe(false, `${was} ${ms.toFixed(0)} ms > ${grenze.toFixed(0)} ms (Kern ${kernArt})`);
}
// Lochzahl → Raster (Breite : Höhe wie 2 : 1 bzw. 1 : 1)
const RASTER: Record<number, [number, number]> = { 100: [10, 10], 200: [20, 10], 400: [20, 20], 800: [40, 20] };

async function platten() {
  console.log(`Platten – Kern ${kernArt}, Löcher Ø ${2 * LOCH_R} im Raster ${TEILUNG} mm, ${DICKE} mm dick, Lochzahlen ${PLATTEN.join(", ")}`);
  for (const n of PLATTEN) {
    const [nx, ny] = RASTER[n] ?? [Math.ceil(Math.sqrt(n)), Math.ceil(n / Math.ceil(Math.sqrt(n)))];
    const z = await plattePruefen({ name: `Platte ${n}`, nx, ny }, { formel: "ungefaehr", kacheln: "genau" });
    if (PLATTE_BUDGET_MS[z.n]) zeitGrenzePruefen(`Anzeige-Netz der Platte mit ${z.n} Löchern`, z.ms, PLATTE_BUDGET_MS[z.n]);
  }
  const a = zeiten.get("Platte 200"), b = zeiten.get("Platte 800");
  if (a && b) {
    const s = steigung(a, b);
    console.log(`  Wachstum 200→800: n^${s.toFixed(2)}`);
    if (PLATTE_ZEIT_NOCH_NICHT) {
      uebersprungen.push(`Wachstum der Platten n^${s.toFixed(2)}`);
      console.log(`  – noch nicht (Kern ${kernArt}): Wachstum n^${s.toFixed(2)}, Grenze n^${PLATTE_WACHSTUM_MAX}`);
    } else pruefe(s <= PLATTE_WACHSTUM_MAX, `Wachstum der Platten 200→800 n^${s.toFixed(2)} > n^${PLATTE_WACHSTUM_MAX} – fällt das Vernetzen auf den gewöhnlichen Weg zurück?`);
  }
}

async function grenzfaelle() {
  console.log(`Grenzfälle – Kern ${kernArt}`);
  // Dichtes Versatzraster: die Ränder überdecken sich in beiden Richtungen, jede Schnittebene trifft Löcher
  await plattePruefen({ name: "Ränder auf den Schnittlinien", nx: 12, ny: 24, zeilenTeilung: 3.5, versatz: true }, { formel: "ungefaehr" });
  // Löcher 0,3 mm vom Plattenrand
  await plattePruefen({ name: "Löcher am Plattenrand", nx: 12, ny: 12, rand: LOCH_R + 0.3 }, { formel: "ungefaehr" });
  await plattePruefen({ name: "Runde Scheibe", nx: 16, ny: 16, scheibe: true });
  // Schräg im Raum: die Platte steht um eine schiefe Achse gedreht und verschoben – die Kacheln richten sich nach der
  // Fläche, nicht nach den Weltachsen
  const s = await plattePruefen({ name: "Schräge Platte 400", nx: 20, ny: 20, matrix: schraeg([1, 2, 3], 37, [15, -25, 40]) }, { formel: "ungefaehr" });
  zeitGrenzePruefen(`Anzeige-Netz der schrägen Platte mit ${s.n} Löchern`, s.ms, PLATTE_BUDGET_MS[400]);
  // Sacklöcher: nur die Oberseite hat Ränder
  const sack = await plattePruefen({ name: "Sacklöcher 400", nx: 20, ny: 20, sack: 3 });
  zeitGrenzePruefen(`Anzeige-Netz der Platte mit ${sack.n} Sacklöchern`, sack.ms, SACK_BUDGET_MS);
  // Unter der Schwelle (119 Ränder je Fläche): Netz unverändert, je Loch nicht viel langsamer als die Platte mit 80
  // Löchern (ungeteilt wächst die Zeit etwa mit n^1,5: gemessen 1,2- bis 1,4-mal so viel je Loch)
  const klein = await plattePruefen({ name: "Platte 80", nx: 10, ny: 8 }, { formel: "genau" });
  const knapp = await plattePruefen({ name: "Platte 119 (unter der Schwelle)", nx: 17, ny: 7 }, { formel: "genau" });
  const verhaeltnis = knapp.ms / knapp.n / (klein.ms / klein.n);
  pruefe(verhaeltnis <= 2, `Platte mit 119 Löchern je Loch ${verhaeltnis.toFixed(2)}-mal so langsam wie mit 80 (höchstens doppelt)`);
}

if (!FALL || FALL === "mantel") await mantel();
if (!FALL || FALL === "platte") await platten();
if (!FALL || FALL === "grenzfaelle") await grenzfaelle();
if (uebersprungen.length) console.log(`noch nicht (Kern ${kernArt}, Teilung ebener Flächen fehlt): ${uebersprungen.length} Zeitgrenzen übersprungen`);
if (fehlschlaege.length) {
  console.log(`✗ ${fehlschlaege.length} Fehlschläge:\n  ${fehlschlaege.join("\n  ")}`);
  process.exit(1);
}
console.log(`✓ Löcher-Budget (Kern ${kernArt})`);
process.exit(0);
