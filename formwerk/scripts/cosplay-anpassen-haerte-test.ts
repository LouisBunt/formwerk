// „An Gliederpuppe anpassen“ unter harten Bedingungen: gebeugte Pose der Puppe (gebaute Figur auf Z = 0), gespiegeltes
// Netzteil oder gespiegelte Figur, skaliertes Netzteil, Hörner am Helm, Teile eines Sets einzeln und zusammen, Vorgaben
// je Quelle (Nutzer/Fernsteuerung), Meldungen in Alltagssprache.
//   node scripts/cosplay-anpassen-haerte-test.ts
// Die Quellen sind hier selbst gebaut: ein WoW-Skelett auf den Gelenken der Figur (oder einer verkleinerten Fassung) und
// Punkte je Knochen. Sollwerte aus dem Aufbau (gleiche Figur → gleiche Lage, Ringe → Umfang 2π·r).
import assert from "node:assert/strict";
import { kernSetzen, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { anforderung, antworten, meldung, starten } from "../src/befehle/rahmen.ts";
import { AnpassenFehler, anpassenRechnen, type FigurPlan, figurSkelett, HELM_LUFT_UMFANG, quellGelenke } from "../src/cosplay/anpassen.ts";
import { ANPASSEN_BEFEHL, anpassenStartwert, cosplayBefehleAnmelden } from "../src/cosplay/befehl.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { type Haut, hautSetzen, hautVerschweissen, type Knochen } from "../src/netz/haut.ts";
import { netzObjekt, netzVorbereiten } from "../src/netz/objekte.ts";
import { leererZustand, mitObjekt, neueId, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { vorgabenLesen, vorgabenMerken } from "../src/zustand/einstellungen.ts";
import { zellenPluginLaden } from "./zellen-plugin.ts";

let n = 0;
// NUR=<Teil des Namens>: nur diese Tests (Gegenprobe einzelner Fälle)
const test = async (name: string, f: () => Promise<void> | void) => {
  if (process.env.NUR && !name.includes(process.env.NUR)) return;
  await f();
  n++;
  console.log(`✓ ${name}`);
};
const nahe = (ist: number, soll: number, msg = "", eps = 1e-6) => assert.ok(Math.abs(ist - soll) <= eps, `${msg}: ${ist} ≠ ${soll}`);

type P3 = [number, number, number];
type Werte = Record<string, number | string | boolean>;
const COSPLAY = (await import("../plugins/cosplay/plugin.js" as string)) as { figurPlanen: (p: object) => { ok: boolean; plan: FigurPlan }; FIGUR_VORGABEN: Werte; POSE_VORGABEN: Record<string, Werte> };
const planFuer = (pose: string): FigurPlan => {
  const r = COSPLAY.figurPlanen({ ...COSPLAY.FIGUR_VORGABEN, ...COSPLAY.POSE_VORGABEN[pose] });
  assert.ok(r.ok, pose);
  return r.plan;
};
const PLAN = planFuer("a-pose");
const EINHEIT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const diag = (x: number, y: number, z: number) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
const FIG = figurSkelett(PLAN, EINHEIT);
const figur = FIG.punkte as Record<string, P3>;
const ZIEL_HELM = FIG.kopf.umfang + HELM_LUFT_UMFANG;

// WoW-Skelett auf Gelenken: [Name, Eltern-Name, Lage]
function wowSkelett(g: Record<string, P3>): Knochen[] {
  const liste: [string, string | null, P3][] = [["bone_0_Root", null, g.becken], ["bone_1_SpineLow", "bone_0_Root", g.becken], ["bone_2_Head", "bone_1_SpineLow", g.kopf]];
  let nr = 3;
  for (const [s, e] of [["links", "L"], ["rechts", "R"]] as const) {
    const sb = `bone_${nr++}_Shoulder${e}`, arm = `bone_${nr++}_Arm${e}`, ell = `bone_${nr++}`, hand = `bone_${nr++}`, finger = `bone_${nr++}_IndexFinger${e}`;
    const seitlich = (g[`schulter-${s}`][0] - g.halsansatz[0]) * 0.15;
    liste.push([sb, "bone_1_SpineLow", [g.halsansatz[0] + seitlich, g.halsansatz[1], g.halsansatz[2]]], [arm, sb, g[`schulter-${s}`]], [ell, arm, g[`ellbogen-${s}`]], [hand, ell, g[`handgelenk-${s}`]], [finger, hand, g[`handEnde-${s}`]]);
    const h = `bone_${nr++}`, k = `bone_${nr++}`, f = `bone_${nr++}`, z = `bone_${nr++}`;
    liste.push([h, "bone_0_Root", g[`huefte-${s}`]], [k, h, g[`knie-${s}`]], [f, k, g[`knoechel-${s}`]], [z, f, g[`fussEnde-${s}`]]);
  }
  const namen = liste.map((x) => x[0]);
  return liste.map(([name, eltern, p]) => ({ name, eltern: eltern === null ? -1 : namen.indexOf(eltern), bindung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, p[0], p[1], p[2], 1] }));
}
// Netzpunkte, je Punkt ganz an einem Knochen
class Quelle {
  pos: number[] = [];
  ind: number[] = [];
  gew: number[] = [];
  readonly knochen: Knochen[];
  constructor(knochen: Knochen[]) {
    this.knochen = knochen;
  }
  punkt(p: readonly number[], knochenEnde: string): number {
    const i = this.knochen.findIndex((x) => x.name.endsWith(knochenEnde));
    assert.ok(i >= 0, knochenEnde);
    this.pos.push(p[0], p[1], p[2]);
    this.ind.push(i, 0, 0, 0);
    this.gew.push(1, 0, 0, 0);
    return this.pos.length / 3 - 1;
  }
  // Ring um die senkrechte Achse durch `mitte` (Radius r, Höhe z); Rückgabe: erster Punkt
  ring(mitte: readonly number[], r: number, z: number, knochenEnde: string, anzahl = 72): number {
    const ab = this.pos.length / 3;
    for (let i = 0; i < anzahl; i++) this.punkt([mitte[0] + r * Math.cos((2 * Math.PI * i) / anzahl), mitte[1] + r * Math.sin((2 * Math.PI * i) / anzahl), z], knochenEnde);
    return ab;
  }
  get positionen() {
    return Float32Array.from(this.pos);
  }
  get haut(): Haut {
    return { knochen: this.knochen, indizes: Uint16Array.from(this.ind), gewichte: Float32Array.from(this.gew) };
  }
}
// Umfang eines Rings aus seinen Punkten (Kreis): 2π · mittlerer Abstand von der Mitte
function ringUmfang(p: ArrayLike<number>, ab: number, anzahl = 72): number {
  const m = [0, 1, 2].map((a) => Array.from({ length: anzahl }, (_, i) => p[3 * (ab + i) + a]).reduce((x, y) => x + y, 0) / anzahl);
  let r = 0;
  for (let i = 0; i < anzahl; i++) r += Math.hypot(p[3 * (ab + i)] - m[0], p[3 * (ab + i) + 1] - m[1], p[3 * (ab + i) + 2] - m[2]);
  return (2 * Math.PI * r) / anzahl;
}
const ringMitte = (p: ArrayLike<number>, ab: number, anzahl = 72) => [0, 1, 2].map((a) => Array.from({ length: anzahl }, (_, i) => p[3 * (ab + i) + a]).reduce((x, y) => x + y, 0) / anzahl);
// Quellgelenke = die der Figur, mit f um das Becken skaliert (eine kleinere Spielfigur)
const skaliert = (f: number): Record<string, P3> => Object.fromEntries(Object.entries(figur).map(([k, p]) => [k, [0, 1, 2].map((a) => figur.becken[a] + f * (p[a] - figur.becken[a])) as P3]));

// ── Pose der Puppe ──
await test("Gebeugte Pose: die Gelenke des Plans stehen wie die gebaute Figur auf dem Boden (Sohle bei Z ≈ 0, nicht 360 mm darüber)", () => {
  for (const pose of ["a-pose", "t-pose", "gehen", "hocke"]) {
    const plan = planFuer(pose);
    assert.ok(Number.isFinite(plan.boden), `${pose}: tiefste Stelle im Plan`);
    const p = figurSkelett(plan, EINHEIT).punkte;
    const sohle = Math.min(p["fussEnde-links"][2], p["fussEnde-rechts"][2]);
    assert.ok(Math.abs(sohle) < 15, `${pose}: Sohle bei ${sohle.toFixed(1)} mm`);
    // Knöchel = Plan-Knöchel um die tiefste Stelle nach unten geschoben
    nahe(p["knoechel-links"][2], plan.gelenke["knoechel-links"][2] - plan.boden!, `${pose} Knöchel`, 1e-9);
  }
});

await test("Querschnitt und Länge hängen nicht von der Pose der Puppe ab: Brustring gleich bei a-pose, t-pose, arme-hoch, hocke, gehen (h = 0, ½, 1)", () => {
  const g = skaliert(0.9);
  const q = new Quelle(wowSkelett(g));
  const ab = q.ring(g.becken, 150, (g.becken[2] + g.halsansatz[2]) / 2, "_SpineLow");
  for (const h of [0, 0.5, 1]) {
    const soll = anpassenRechnen(q.positionen, q.haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    const sollU = ringUmfang(soll.positionen, ab);
    const sollAbstand = ringMitte(soll.positionen, ab)[2] - FIG.punkte.becken[2];
    for (const pose of ["t-pose", "arme-hoch", "hocke", "gehen"]) {
      const plan = planFuer(pose);
      const r = anpassenRechnen(q.positionen, q.haut, plan, EINHEIT, { heldenhaftigkeit: h });
      nahe(ringUmfang(r.positionen, ab), sollU, `h=${h} ${pose}: Brustring`, 0.01);
      // und er sitzt in gleicher Höhe über dem Becken der (gebauten) Figur
      nahe(ringMitte(r.positionen, ab)[2] - figurSkelett(plan, EINHEIT).punkte.becken[2], sollAbstand, `h=${h} ${pose}: Höhe über dem Becken`, 0.01);
    }
  }
});

// ── Spiegelung ──
await test("Gespiegeltes Netzteil (Spiegeln in X oder Y): Brust bleibt vorne, das linke Teil landet gespiegelt auf der rechten Seite der Puppe", () => {
  const q = new Quelle(wowSkelett(figur));
  const brustZ = 0.75 * figur.halsansatz[2] + 0.25 * figur.becken[2];
  const brust = q.punkt([0, -160, brustZ], "_SpineLow"), ruecken = q.punkt([0, 160, brustZ], "_SpineLow");
  const arm = q.punkt([0, 1, 2].map((a) => (figur["schulter-links"][a] + figur["ellbogen-links"][a]) / 2), "_ArmL");
  for (const P of [diag(-1, 1, 1), diag(1, -1, 1)]) {
    // Figur unverändert in der Welt: Lage der Figur in Netzkoordinaten = Platzierung des Netzteils invers (P = P⁻¹)
    const r = anpassenRechnen(q.positionen, q.haut, PLAN, P, { heldenhaftigkeit: 0 });
    const welt = (i: number) => [P[0] * r.positionen[3 * i], P[5] * r.positionen[3 * i + 1], P[10] * r.positionen[3 * i + 2]];
    assert.ok(welt(brust)[1] < -100, `P=${P[0]},${P[5]}: Brust vorne (−Y), ist ${welt(brust)[1]}`);
    assert.ok(welt(ruecken)[1] > 100, `P=${P[0]},${P[5]}: Rücken hinten, ist ${welt(ruecken)[1]}`);
    nahe(welt(brust)[2], brustZ, "Brusthöhe", 1e-3);
    assert.ok(welt(arm)[0] < -100, `P=${P[0]},${P[5]}: Armstück auf der rechten Seite der Puppe (−X), ist ${welt(arm)[0]}`);
    if (P[0] < 0) for (let i = 0; i < q.pos.length; i++) nahe(r.positionen[i], q.pos[i], `Spiegel X: Punkt passt schon [${i}]`, 1e-3);
  }
});

await test("Gespiegelte Gliederpuppe: Brust bleibt vorne, das linke Teil sitzt auf der geometrisch linken Seite", () => {
  const q = new Quelle(wowSkelett(figur));
  const brustZ = 0.75 * figur.halsansatz[2] + 0.25 * figur.becken[2];
  const brust = q.punkt([0, -160, brustZ], "_SpineLow");
  const arm = q.punkt([0, 1, 2].map((a) => (figur["schulter-links"][a] + figur["ellbogen-links"][a]) / 2), "_ArmL");
  const r = anpassenRechnen(q.positionen, q.haut, PLAN, diag(-1, 1, 1), { heldenhaftigkeit: 0.5 });
  assert.ok(r.positionen[3 * brust + 1] < -100, `Brust vorne: ${r.positionen[3 * brust + 1]}`);
  assert.ok(r.positionen[3 * arm] > 100, `Armstück links (+X): ${r.positionen[3 * arm]}`);
});

// ── Maßstab ──
await test("Skaliertes Netzteil (×2): Helm innen Kopfumfang + Polster in mm (nicht in Netzeinheiten), Meldung stimmt mit der Welt überein", () => {
  for (const s of [2, 0.1]) {
    // Netzeinheit = s mm: Netzpunkte sind die Figur ÷ s; Figur in Netzkoordinaten = diag(1/s)
    const g = Object.fromEntries(Object.entries(figur).map(([k, p]) => [k, p.map((x) => x / s) as P3]));
    const q = new Quelle(wowSkelett(g));
    const hz = figur.kopf[2] + FIG.kopf.anteil * (figur.kopfOben[2] - figur.kopf[2]);
    const ab = q.ring(g.kopf, 115 / s, hz / s, "_Head");
    const r = anpassenRechnen(q.positionen, q.haut, PLAN, diag(1 / s, 1 / s, 1 / s), { heldenhaftigkeit: 0 });
    assert.ok(r.helm, `s=${s}: Helm erkannt`);
    nahe(s * ringUmfang(r.positionen, ab), ZIEL_HELM, `s=${s}: Helm in der Welt`, 2);
    nahe(r.helm!.umfang, ZIEL_HELM, `s=${s}: gemeldeter Umfang`, 2);
    nahe(r.helm!.ziel, ZIEL_HELM, `s=${s}: Ziel in mm`, 1e-6);
    assert.deepEqual(r.fuesse, {}, `s=${s}: Füße stehen schon`);
  }
});

await test("Auf fast nichts skaliert: klare Ablehnung statt Unsinn", () => {
  const q = new Quelle(wowSkelett(figur));
  q.punkt(figur.becken, "_SpineLow");
  for (const m of [diag(1e-9, 1e-9, 1e-9), diag(0, 1, 1), diag(Number.NaN, 1, 1)])
    assert.throws(() => anpassenRechnen(q.positionen, q.haut, PLAN, m), (e: Error) => e instanceof AnpassenFehler && /skaliert/.test(e.message));
});

// ── Kopf: Hörner und Sets ──
await test("Horn am Helm (150 / 400 mm) staucht den Helm nicht: Abstand der Innenringe wie ohne Horn (h = 0, ½)", () => {
  const g = skaliert(0.9);
  const ohne = new Quelle(wowSkelett(g));
  const a = ohne.ring(g.kopf, 100, g.kopf[2] + 20, "_Head", 36), b = ohne.ring(g.kopf, 100, g.kopf[2] + 120, "_Head", 36);
  for (const h of [0, 0.5]) {
    const r0 = anpassenRechnen(ohne.positionen, ohne.haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    const abstand0 = ringMitte(r0.positionen, b, 36)[2] - ringMitte(r0.positionen, a, 36)[2];
    for (const horn of [150, 400]) {
      const mit = new Quelle(wowSkelett(g));
      mit.pos = [...ohne.pos]; mit.ind = [...ohne.ind]; mit.gew = [...ohne.gew];
      mit.punkt([g.kopf[0], g.kopf[1], g.kopf[2] + 120 + horn], "_Head");
      const r = anpassenRechnen(mit.positionen, mit.haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
      nahe(ringMitte(r.positionen, b, 36)[2] - ringMitte(r.positionen, a, 36)[2], abstand0, `h=${h} Horn ${horn} mm: Ringabstand`, 0.01);
      for (const i of [a, b]) nahe(ringUmfang(r.positionen, i, 36), ringUmfang(r0.positionen, i, 36), `h=${h} Horn ${horn}: Ringumfang`, 0.01);
    }
  }
});

await test("Set aus zwei Teilen: Brustplatte einzeln und zusammen mit einem Helm samt 500-mm-Horn gleich skaliert (h = 0, ½, 1)", () => {
  const g = skaliert(0.85);
  const k = wowSkelett(g);
  const brustZ = (g.becken[2] + g.halsansatz[2]) / 2;
  const allein = new Quelle(k);
  const ab = allein.ring(g.becken, 150, brustZ, "_SpineLow");
  const set = new Quelle(k);
  set.ring(g.becken, 150, brustZ, "_SpineLow");
  set.ring(g.kopf, 110, g.kopf[2] + 60, "_Head");
  set.punkt([g.kopf[0], g.kopf[1], g.kopf[2] + 500], "_Head");
  for (const h of [0, 0.5, 1]) {
    const r1 = anpassenRechnen(allein.positionen, allein.haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    const r2 = anpassenRechnen(set.positionen, set.haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    nahe(ringUmfang(r2.positionen, ab), ringUmfang(r1.positionen, ab), `h=${h}: Brustplatte`, 0.01);
    for (let i = 0; i < 3 * 72; i++) nahe(r2.positionen[3 * ab + i], r1.positionen[3 * ab + i], `h=${h}: Brustpunkt ${i}`, 0.01);
  }
});

// ── Sohle bei gebeugter Pose, ungleichmäßig skaliert ──
await test("Gebeugte Pose: der Stiefel kommt auf die Unterseite des gebauten Fußes – Stiefelhöhe (Knöchel bis Sohle) bleibt 0,7–1,3 der A-Pose", () => {
  // Natürlicher Stiefel: Ringe am Fußknochen vom Knöchel bis zum Boden der Figur (A-Pose), dazu die Zehenspitze
  const k = wowSkelett(figur);
  const q = new Quelle(k);
  const ab: Record<string, number> = {};
  for (const s of ["links", "rechts"]) {
    const fk = k.findIndex((b) => b.bindung[12] === figur[`knoechel-${s}`][0] && b.bindung[13] === figur[`knoechel-${s}`][1] && b.bindung[14] === figur[`knoechel-${s}`][2] && b.name !== k[0].name);
    const ende = `_${fk}`;
    assert.ok(k[fk].name.endsWith(ende), "Fußknochen");
    ab[s] = q.pos.length / 3;
    for (const t of [0, 0.5, 1]) q.ring(figur[`knoechel-${s}`], 45, t * figur[`knoechel-${s}`][2], ende, 24);
    q.punkt(figur[`fussEnde-${s}`], ende);
  }
  // Stiefelhöhe entlang des Fußknochens: Abstand Knöchelring → Bodenring; tiefster Stiefelpunkt
  const hoehe = (r: { positionen: Float32Array }, s: string) => {
    const unten = ringMitte(r.positionen, ab[s], 24), oben = ringMitte(r.positionen, ab[s] + 48, 24);
    return Math.hypot(oben[0] - unten[0], oben[1] - unten[1], oben[2] - unten[2]);
  };
  const tiefst = (r: { positionen: Float32Array }, s: string) => {
    let t = Infinity;
    for (let i = ab[s]; i < ab[s] + 73; i++) t = Math.min(t, r.positionen[3 * i + 2]);
    return t;
  };
  const a = anpassenRechnen(q.positionen, q.haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 });
  for (const pose of ["gehen", "hocke"]) {
    const plan = planFuer(pose);
    const r = anpassenRechnen(q.positionen, q.haut, plan, EINHEIT, { heldenhaftigkeit: 0 });
    const p = figurSkelett(plan, EINHEIT).sohlen;
    for (const s of ["links", "rechts"] as const) {
      const f = hoehe(r, s) / hoehe(a, s);
      assert.ok(f > 0.7 && f < 1.3, `${pose} ${s}: Stiefelhöhe ${hoehe(r, s).toFixed(1)} statt ${hoehe(a, s).toFixed(1)} mm (Faktor ${f.toFixed(2)})`);
      // der Stiefel steht auf der Unterseite des gebauten Fußes (die Puppe steht auf Z = 0), nicht auf der Zehenspitze
      nahe(tiefst(r, s), p[s][2], `${pose} ${s}: tiefster Stiefelpunkt auf der Fußunterseite`, 5);
      assert.ok(Math.abs(p[s][2]) < 5, `${pose} ${s}: Fußunterseite bei ${p[s][2].toFixed(1)} mm`);
    }
  }
});

await test("Ungleichmäßig skaliertes oder verzerrtes Netzteil: klare Ablehnung statt falschem Helm-Maß", () => {
  const q = new Quelle(wowSkelett(skaliert(0.9)));
  q.ring(figur.kopf, 100, figur.kopf[2] + 60, "_Head");
  const scher = [...EINHEIT];
  scher[4] = 0.3; // Y-Achse in X geschert
  for (const m of [diag(1, 1, 1 / 3), diag(1 / 3, 1 / 3, 1), diag(1, 1.02, 1), scher])
    assert.throws(() => anpassenRechnen(q.positionen, q.haut, PLAN, m), (e: Error) => e instanceof AnpassenFehler && /ungleichmäßig/.test(e.message) && !/[a-z]+[A-Z]|_/.test(e.message));
  // gleichmäßig skaliert und gedreht geht weiter
  const c = Math.cos(0.4) * 2, si = Math.sin(0.4) * 2;
  assert.doesNotThrow(() => anpassenRechnen(q.positionen, q.haut, PLAN, [c, si, 0, 0, -si, c, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1]));
});

// ── Meldungen ──
await test("Fremdes Skelett (Mixamo-Namen): Meldung nennt die Körperteile in Alltagssprache und welche Skelette erkannt werden", () => {
  const namen = ["mixamorig:Hips", "mixamorig:Spine", "mixamorig:LeftArm", "mixamorig:RightArm", "mixamorig:Head"];
  const knochen: Knochen[] = namen.map((name, i) => ({ name, eltern: i === 0 ? -1 : i < 2 ? 0 : 1, bindung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i * 10, 0, 100 + i * 10, 1] }));
  const haut: Haut = { knochen, indizes: new Uint16Array(4), gewichte: Float32Array.from([1, 0, 0, 0]) };
  assert.throws(() => quellGelenke(haut, Float32Array.from([0, 0, 0])), (e: Error) => {
    assert.ok(e instanceof AnpassenFehler);
    assert.match(e.message, /linke Schulter, rechte Schulter, Kopf, Becken/);
    assert.match(e.message, /WoW-Exporten/);
    assert.doesNotMatch(e.message, /schulter-links|schulter-rechts|wurzel|\bkopf\b/);
    return true;
  });
  const ohneTeil: FigurPlan = { ...PLAN, teile: PLAN.teile.filter((t) => t.rolle !== "kopf") };
  assert.throws(() => figurSkelett(ohneTeil, EINHEIT), (e: Error) => e instanceof AnpassenFehler && /Gliederpuppe ist unvollständig/.test(e.message) && !/„kopf“/.test(e.message));
});

// ── Befehl: Vorgaben je Quelle, keine Wahl ohne Wirkung ──
async function kernLaden(): Promise<KernV2> {
  const { setOC } = await import("replicad");
  const oc = await (await import("replicad-opencascadejs")).default({ print: () => {} });
  setOC(oc);
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
grundwerkzeugeAnmelden();
const entladen = await zellenPluginLaden("cosplay");
cosplayBefehleAnmelden();
const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function frageDa(): Promise<void> {
  for (let t = 0; !anforderung.value; t++) {
    if (t > 5000) throw new Error(`keine Frage (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
async function szene(): Promise<{ netz: string; figur: string }> {
  uebernehmen("Leeren", leererZustand());
  const q = new Quelle(wowSkelett(figur));
  for (const [kn, p] of [["_SpineLow", figur.becken], ["_Head", figur.kopf], ["_ArmL", figur["schulter-links"]]] as const) for (const d of [[0, 0, 0], [20, 0, 0], [0, 20, 0]]) q.punkt([p[0] + d[0], p[1] + d[1], p[2] + d[2]], kn);
  const positionen = q.positionen;
  const { netz } = await netzVorbereiten(positionen, Uint32Array.from({ length: positionen.length / 3 }, (_, i) => i));
  hautSetzen(netz, hautVerschweissen(positionen, q.haut, netz.positionen));
  const o = netzObjekt("Teil", netz);
  uebernehmen("Netz", { ...zustand.value, szene: mitObjekt(zustand.value.szene, o) });
  const handle = await (await import("../src/app/zustand.ts")).k().anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 10, 10] } });
  const f = { id: neueId(), name: "Rumpf", art: "koerper", handle, platzierung: EINHEIT, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], erzeuger: { art: "cosplay--figur", version: 1, parameter: { ...COSPLAY.FIGUR_VORGABEN } } } as unknown as SzObjekt;
  uebernehmen("Figur", { ...zustand.value, szene: mitObjekt(zustand.value.szene, f) });
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [o.id, f.id], teile: [] } }, true);
  return { netz: o.id, figur: f.id };
}
async function lauf(o: { quelle?: "nutzer" | "fern"; vorgaben?: "standard" | "zuletzt" }, wert: number): Promise<{ start: number; wahl: unknown }> {
  await szene();
  const l = starten(ANPASSEN_BEFEHL, o);
  await frageDa();
  const a = anforderung.value!;
  const start = a.felder![0].wert as number, wahl = a.wahl;
  antworten({ art: "werte", werte: [wert] });
  const e = await l;
  assert.equal(e.status, "fertig", meldung.value?.text);
  return { start, wahl };
}

await test("Befehl: Heldenhaftigkeit – der Nutzer bekommt seinen letzten Wert, Fernsteuerung den Standard 50 (Vorgabe „zuletzt“: den gemerkten); Fern überschreibt nichts", async () => {
  vorgabenMerken(ANPASSEN_BEFEHL, { heldenhaftigkeit: 50 });
  const eins = await lauf({}, 0);
  assert.equal(eins.start, 50);
  assert.equal(eins.wahl, undefined, "keine Wahl männlich/weiblich, solange sie nichts ändert");
  assert.equal(vorgabenLesen(ANPASSEN_BEFEHL).heldenhaftigkeit, 0, "Nutzerwert gemerkt");
  assert.equal((await lauf({ quelle: "fern" }, 100)).start, 50, "Fern ohne Vorgabe: Standard");
  assert.equal(vorgabenLesen(ANPASSEN_BEFEHL).heldenhaftigkeit, 0, "Fern hat die Vorgabe des Nutzers nicht überschrieben");
  assert.equal((await lauf({ quelle: "fern", vorgaben: "zuletzt" }, 30)).start, 0, "Fern mit Vorgabe „zuletzt“");
  assert.equal((await lauf({}, 20)).start, 0, "Nutzer: sein letzter Wert");
  assert.equal(anpassenStartwert({ quelle: "nutzer" }), 20);
  assert.equal(anpassenStartwert({ quelle: "fern", vorgaben: "standard" }), 50);
});

await test("Befehl: eine Wahl-Antwort (etwa „mensch-weiblich“) wird abgelehnt statt still verrechnet", async () => {
  await szene();
  const l = starten(ANPASSEN_BEFEHL, { quelle: "fern" });
  await frageDa();
  antworten({ art: "wahl", wert: "mensch-weiblich" });
  await schlaf(5);
  await frageDa();
  assert.ok(anforderung.value!.abgelehnt, "abgelehnt");
  assert.doesNotMatch(anforderung.value!.abgelehnt!.grund, /mensch-/);
  antworten({ art: "fertig" });
  assert.equal((await l).status, "fertig");
});
entladen();

console.log(`\n${n} Tests bestanden`);
process.exit(0);
