// reine Passgeometrie. Seit 0.8.6 (druckerfrei): Spiel radial und axial sind Parameter (Passung eng/normal/
// lose setzt beide: 0,15/0,2/0,3), die Nasenmaße kommen aus den Startwerten (STARTWERTE.bajonett, Bestand der 0,4er),
// Höhen gelten wie eingegeben (kein Schichtraster), Probering und Bett-Prüfung entfallen. Alte Projekte, deren Profil
// andere Formmaße hatte (Düse 1,0, gerasterte Nasen), behalten sie im verborgenen Parameter `form` (Migration).
import { z } from "zod";
import { altRasterOderStandard, altWert, type MigrationsKontext, STARTWERTE } from "../api/daten.ts";
import { type DrehProfil, drehprofilAusEcken, type P2 } from "../api/geometrie.ts";
import type { Parameter, PlanErgebnis } from "../api/erzeuger.ts";
import { gebiet, tr } from "../api/sprache.ts";

export const BAJONETT_VERSION = 2;
export const B = STARTWERTE.bajonett;
const MIN_WAND = STARTWERTE.grenze.wand; // 0,9 = zwei Linien
const NASEN_RESERVE = 0.4; // Nasenhöhe ≥ Flanke + Einführung + 0,4 (zwei Schichten 0,2)
export const PASSUNG_SPIEL: Readonly<Record<"eng" | "normal" | "lose", { spiel: number; spielAxial: number }>> = Object.freeze({
  eng: { spiel: 0.15, spielAxial: 0.15 }, normal: { spiel: 0.2, spielAxial: 0.2 }, lose: { spiel: 0.3, spielAxial: 0.3 },
});
export const BAJONETT_KOPPLUNG = { passung: PASSUNG_SPIEL };

// Formmaße aus dem Profil (Regel „Geometrie bleibt“): die Startwerte, für alte Projekte die Werte von damals.
// `form` ist JSON {Feld: Wert} mit den abweichenden Feldern – nur die Migration setzt es, die Info nennt es.
export const FORM_FELDER = ["nasenTiefe", "nasenHoehe", "nasenLage", "halsWand", "verankerung", "restWand", "stegMin", "randMin", "rastSanft", "rastFest", "rastRadius", "minWand"] as const;
type FormFeld = (typeof FORM_FELDER)[number];
export type BajonettForm = Readonly<typeof B & { minWand: number }>;
const FORM_NAMEN: Readonly<Record<FormFeld, string>> = {
  nasenTiefe: tr("Nasentiefe"), nasenHoehe: tr("Nasenhöhe"), nasenLage: tr("Nasenlage"), halsWand: tr("Halswand"), verankerung: tr("Verankerung"), restWand: tr("Restwand"),
  stegMin: tr("Mindeststeg"), randMin: tr("Mindest-Randsteg"), rastSanft: tr("Rast sanft"), rastFest: tr("Rast fest"), rastRadius: tr("Rastradius"), minWand: tr("Mindestwand"),
};
export function bajonettForm(form: string): BajonettForm | null {
  const start: BajonettForm = { ...B, minWand: MIN_WAND };
  if (!form) return start;
  try {
    const roh = JSON.parse(form) as Record<string, unknown>;
    const neu: Record<string, number> = { ...start };
    for (const f of FORM_FELDER) {
      const v = roh[f];
      if (v === undefined) continue;
      if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 20) return null;
      neu[f] = v;
    }
    return neu as unknown as BajonettForm;
  } catch {
    return null;
  }
}

export const BajonettSchema = z.object({
  ziel: z.enum(["eigen", "vereinen"]), oeffnung: z.enum(["durchbrechen", "geschlossen"]), "fest.passung": z.string(),
  mitte: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
  durchmesser: z.number().finite().min(15).max(180), hoehe: z.number().finite().min(4).max(150),
  winkel: z.number().finite().min(20).max(160), nasen: z.number().int().min(2).max(4),
  passung: z.enum(["eng", "normal", "lose"]), rast: z.enum(["aus", "sanft", "fest"]),
  richtung: z.enum(["rechts", "links"]), flanke: z.enum(["45", "flach"]), hals: z.enum(["rohr", "voll"]),
  druckstellung: z.enum(["daneben", "aufgesteckt"]),
  spiel: z.number().finite().min(0.05).max(1.5), spielAxial: z.number().finite().min(0.05).max(1.5),
  einfuehrung: z.number().finite().min(0).max(2), deckplatte: z.number().finite().min(0).max(10),
  wand: z.number().finite().min(0).max(10),
  form: z.string().max(500).default(""), // Formmaße aus 0.8 (s. FORM_FELDER), sonst leer
}).strict();
export type BajonettParameter = z.infer<typeof BajonettSchema>;
export interface BajonettProfil { profil: DrehProfil; winkel: number; start: number }
export interface BajonettPlan {
  parameter: BajonettParameter;
  radius: number; aussenRadius: number; innenRadius: number;
  hoehe: number; oben: number; rand: number; winkel: number; winkelMax: number;
  spielR: number; spielZ: number; axialspiel: number; beta: number;
  hals: BajonettProfil; nasen: BajonettProfil[]; deckel: BajonettProfil; ausschnitte: BajonettProfil[];
  rast: { mitte: [number, number, number]; radius: number; hoehe: number }[];
  form: BajonettForm; // wirksame Formmaße (Startwerte oder aus 0.8)
}
const grad = (r: number) => r * 180 / Math.PI;
// Zahlen in Meldungen deutsch („0,25“), mit fester Nachkommazahl
const de = (x: number, n: number) => x.toLocaleString(gebiet(), { minimumFractionDigits: n, maximumFractionDigits: n });
const kontur = (punkte: P2[], winkel = 360, start = 0): BajonettProfil => ({ profil: drehprofilAusEcken(punkte), winkel, start });
export function bajonettVorgaben(): BajonettParameter {
  return { ziel:"eigen", oeffnung:"geschlossen", "fest.passung":"", mitte: [0,0,0], durchmesser: 50, hoehe: 12, winkel: 90, nasen: 3, passung: "normal", rast: "sanft", richtung: "rechts", flanke: "45", hals: "rohr", druckstellung: "daneben", ...PASSUNG_SPIEL.normal, einfuehrung: B.einfuehrung, deckplatte: B.deckplatte, wand: 0, form: "" };
}
export function bajonettPlan(eingabe: BajonettParameter): PlanErgebnis<BajonettPlan> {
  const geprueft = BajonettSchema.safeParse(eingabe);
  if (!geprueft.success) return { ok: false, fehler: geprueft.error.issues[0]?.message ?? tr("Ungültige Maße"), feld: String(geprueft.error.issues[0]?.path[0] ?? "durchmesser") };
  const p=geprueft.data;
  if(p["fest.passung"]){
    try { const fest=JSON.parse(p["fest.passung"]) as Record<string,unknown>;
      for(const [k,v] of Object.entries(fest))if(JSON.stringify(p[k as keyof BajonettParameter])!==JSON.stringify(v))return {ok:false,fehler:tr("Partner ist flach – Passmaße sind gesperrt; nur Deckplatte und Außenwand ändern"),feld:k};
    } catch {return {ok:false,fehler:tr("Gespeicherte Passmaße sind ungültig")};}
  }
  return rechnen(p);
}
function rechnen(p: BajonettParameter): PlanErgebnis<BajonettPlan> {
  const b = bajonettForm(p.form), hinweise: string[] = [];
  if (!b) return { ok: false, fehler: tr("Gespeicherte Formmaße sind ungültig"), feld: "durchmesser" };
  const MIN_WAND = b.minWand;
  const sr = p.spiel, sz = p.spielAxial;
  const r = p.durchmesser / 2, rd = r + sr, rt = r + b.nasenTiefe, rg = rt + sr;
  const wandHals = Math.max(b.halsWand, MIN_WAND + b.verankerung);
  const wand = Math.max(p.wand, b.nasenTiefe + Math.max(MIN_WAND, b.restWand));
  if (p.wand > 0 && p.wand < wand) hinweise.push(tr`Deckelwand auf ${de(wand, 2)} mm angehoben`);
  const ra = rd + wand;
  if (wandHals >= r) return { ok: false, fehler: tr("Halswand lässt keine Rohröffnung übrig"), feld: "durchmesser" };
  const breite = Math.min(20, Math.max(6, .15 * p.durchmesser));
  const beta = breite / r, steg = Math.max(2 * MIN_WAND, b.stegMin);
  const winkelMax = 360 / p.nasen - grad(beta + 2 * sr / r + steg / r);
  if (winkelMax < 20 || (p.durchmesser < 30 && p.nasen > 2)) return { ok: false, fehler: tr("Zu wenig Steg zwischen den Schlitzen – 2 Nasen oder größeren Durchmesser wählen"), feld: "nasen" };
  const winkel = p.winkel <= winkelMax ? p.winkel : Math.floor(winkelMax / b.winkelRaster) * b.winkelRaster;
  if (winkel !== p.winkel) hinweise.push(tr`Drehwinkel auf ${winkel.toLocaleString(gebiet())}° geklemmt (θmax ${de(winkelMax, 1)}°)`);
  const zn = b.nasenLage, hn = b.nasenHoehe, ce = p.einfuehrung, top = p.deckplatte;
  const t = p.flanke === "45" ? 1 : 0, cos = p.flanke === "45" ? Math.SQRT1_2 : 1;
  const hmin = zn + hn + sz + 1;
  const hoehe = Math.max(p.hoehe, hmin);
  if (hoehe !== p.hoehe) hinweise.push(tr`Halshöhe auf ${de(hoehe, 2)} mm angehoben`);
  const rand = 2 * sz, oben = hoehe + rand + top, zo = zn + hn + sz;
  const zf = (rr: number) => zn - sz / cos + (rr - r) * t;
  if (zf(rd) - rand < b.randMin - 1e-8) return { ok: false, fehler: tr("Randsteg unter der Nut ist zu dünn – weniger Spiel wählen"), feld: "spielAxial" };
  if (hn < b.nasenTiefe * t + ce + NASEN_RESERVE) return { ok: false, fehler: tr("Nasenhöhe reicht für Flanke und Einführschräge nicht aus"), feld: "einfuehrung" };
  if (top < STARTWERTE.hoehe.deckplatteMin - 1e-9) return { ok: false, fehler: tr`Deckplatte mindestens ${de(STARTWERTE.hoehe.deckplatteMin, 1)} mm`, feld: "deckplatte" };
  const profilHals = kontur([[p.hals === "voll" ? 0 : r - wandHals, 0], [r, 0], [r, hoehe], [p.hals === "voll" ? 0 : r - wandHals, hoehe]]);
  const naseP: P2[] = [[r-b.verankerung, zn-b.verankerung*t], [rt, zn+b.nasenTiefe*t], [rt, zn+hn-ce]];
  if (ce > 0) naseP.push([rt-ce, zn+hn]);
  naseP.push([r-b.verankerung, zn+hn]);
  const deckP: P2[] = [[0, hoehe+rand], [rd, hoehe+rand], [rd, rand+ce], [rd+ce, rand], [ra, rand], [ra, oben-ce], [ra-ce, oben], [0, oben]];
  // Bei ce=0 fallen jeweils zwei aufeinanderfolgende Punkte zusammen.
  const sauber = (ps: P2[]) => ps.filter((q,i) => !i || q[0] !== ps[i-1][0] || q[1] !== ps[i-1][1]);
  const nasen: BajonettProfil[] = [], ausschnitte: BajonettProfil[] = [], rast: BajonettPlan["rast"] = [];
  const sigma = p.richtung === "rechts" ? 1 : -1, gamma = winkel + grad(beta + 2*sr/r), schlitz = grad(beta + 2*sr/r);
  const ueber = p.rast === "aus" ? 0 : p.rast === "sanft" ? b.rastSanft : b.rastFest;
  if (ueber > 0 && b.rastRadius <= ueber + sr) return { ok: false, fehler: tr("Rastradius reicht für Überdeckung und Radialspiel nicht aus"), feld: "rast" };
  for (let i=0; i<p.nasen; i++) {
    const phi = i*360/p.nasen;
    nasen.push(kontur(sauber(naseP), grad(beta), phi-grad(beta)/2));
    const nutStart = sigma === 1 ? phi-winkel-grad(beta/2+sr/r) : phi-grad(beta/2+sr/r);
    ausschnitte.push(kontur([[rd-b.verankerung,zf(rd-b.verankerung)], [rg,zf(rg)], [rg,zo], [rd-b.verankerung,zo]], gamma, nutStart));
    ausschnitte.push(kontur([[rd-b.verankerung,rand-1], [rg,rand-1], [rg,zo], [rd-b.verankerung,zo]], schlitz, phi-sigma*winkel-schlitz/2));
    if (ueber > 0) {
      const a = (phi-sigma*grad(beta/2+sr/r+b.rastRadius/rt))*Math.PI/180, rr = rt-ueber+b.rastRadius, z = zn+b.nasenTiefe;
      rast.push({ mitte: [rr*Math.cos(a),rr*Math.sin(a),z], radius: b.rastRadius, hoehe: zo+b.kernUeberstand-z });
    }
  }
  const plan: BajonettPlan = { parameter: {...p,winkel,hoehe}, radius:r, aussenRadius:ra, innenRadius:rd, hoehe, oben, rand, winkel, winkelMax, spielR:sr, spielZ:sz, axialspiel:sz+sz/cos, beta, hals:profilHals, nasen, deckel:kontur(sauber(deckP)), ausschnitte, rast, form: b };
  const alt = FORM_FELDER.filter((f) => b[f] !== (f === "minWand" ? STARTWERTE.grenze.wand : B[f])).map((f) => `${FORM_NAMEN[f]} ${de(b[f], 2)}`);
  return { ok:true, plan, info:[{name:tr("Passung"), wert:tr`Spiel r/t/z ${de(sr, 2)} / ${de(sr, 2)} / ${de(sz, 2)} mm · θmax ${de(winkelMax, 1)}° · Axialspiel ${de(sz+sz/cos, 2)} mm`}, ...(alt.length ? [{ name: tr("aus 0.8 übernommen"), wert: alt.join(" · ") }] : [])], hinweise };
}

// ── Migration v1 → v2 ──────────────────────────────────────────────────────────────────────────────
// spiel ← passung.spielGleiten · f, spielAxial ← max(s/2; s·f) (f eng 0,7 · normal 1 · lose 1,4; s = Schicht „wie
// gebaut“). Mit „Z ins Schichtraster“ frieren Halshöhe (samt Anhebung auf die Mindesthöhe), Deckplatte und Einführung
// gerastert ein; Probering und zRaster entfallen (Probe-Teile werden flach). Gesperrte Passmaße („fest.passung“) folgen.
// Formmaße des Profils (bajonett.*, mit Raster: Nasenlage/-höhe gerastert; Randsteg mindestens 4 Schichten; Mindestwand
// = 2 × Linie) gehen nach `form`, soweit sie anders rechnen als die Startwerte – die Mindestwand nur, wenn sie Halswand,
// Deckelwand (auto) oder Mindeststeg ändert.
const FEST_FELDER = ["durchmesser", "hoehe", "winkel", "nasen", "passung", "rast", "richtung", "flanke", "hals", "einfuehrung", "spiel", "spielAxial", "mitte"] as const;
export function bajonettFest(p: BajonettParameter): string { return JSON.stringify(Object.fromEntries(FEST_FELDER.map(k => [k, p[k]]))); }
export function bajonettMigrieren(alt: Parameter, _von: number, k?: MigrationsKontext): Parameter {
  const { probering: _p, zRaster, ...rest } = alt;
  void _p;
  const r = altRasterOderStandard(k);
  const f = ({ eng: 0.7, normal: 1, lose: 1.4 } as Record<string, number>)[String(alt.passung)] ?? 1;
  const glatt = (x: number) => Math.round(x * 1e9) / 1e9;
  const sr = glatt(altWert(k, "passung.spielGleiten", PASSUNG_SPIEL.normal.spiel) * f), sz = glatt(Math.max(r.schicht / 2, r.schicht * f));
  const neu: Parameter = { ...rest, spiel: sr, spielAxial: sz };
  const raster = (z: number) => (zRaster !== false ? glatt(Math.ceil((z - 1e-10) / r.schicht) * r.schicht) : z);
  const wert = (f: Exclude<FormFeld, "minWand">) => altWert(k, `bajonett.${f}`, B[f]);
  const form: Record<string, number> = {};
  for (const f of FORM_FELDER) {
    if (f === "minWand") continue;
    let v = wert(f);
    if (f === "nasenLage" || f === "nasenHoehe") v = raster(v);
    if (f === "randMin") v = Math.max(v, altWert(k, "bajonett.randSchichten", 0) * r.schicht);
    if (Math.abs(v - B[f]) > 1e-9) form[f] = glatt(v);
  }
  const mw = altWert(k, "minWand", MIN_WAND), fv = (f: Exclude<FormFeld, "minWand">) => form[f] ?? B[f];
  const regeln = (w: number) => [Math.max(fv("halsWand"), w + fv("verankerung")), fv("nasenTiefe") + Math.max(w, fv("restWand")), Math.max(2 * w, fv("stegMin"))];
  if (regeln(mw).some((x, i) => Math.abs(x - regeln(MIN_WAND)[i]) > 1e-9)) form.minWand = glatt(mw);
  neu.form = Object.keys(form).length ? JSON.stringify(form) : "";
  if (zRaster !== false) {
    const zahl = (x: unknown, sonst: number) => (typeof x === "number" && Number.isFinite(x) ? x : sonst);
    neu.einfuehrung = raster(zahl(alt.einfuehrung, B.einfuehrung));
    neu.deckplatte = raster(zahl(alt.deckplatte, B.deckplatte));
    const hmin = fv("nasenLage") + fv("nasenHoehe") + sz + 1;
    neu.hoehe = raster(Math.max(zahl(alt.hoehe, 12), hmin));
  }
  if (typeof alt["fest.passung"] === "string" && alt["fest.passung"]) {
    const g = BajonettSchema.safeParse(neu);
    if (g.success) neu["fest.passung"] = bajonettFest(g.data);
  }
  return neu;
}
