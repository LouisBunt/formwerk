// F7: Kantenpaar → ein atomarer G1-Paarlauf mit Vorschau und gespeicherten Basen. F13 D2 (druckerfrei): Spalt, Stiftloch-
// Zugabe, kleinster axialer Spalt und Mindestwand sind Parameter mit Startwert; keine Spielprobe mehr.
import { z } from "zod";
import type { Kontext, Feld, WahlGruppe } from "../../befehle/rahmen.ts";
import { meldung } from "../../befehle/rahmen.ts";
import { ausfuehrungSetzen, skriptSetzen } from "../../befehle/register.ts";
import { ABSCHNITT_PASSUNG, spielFeld, zugabeFeld } from "../../befehle/zugaben.ts";
import { altRasterOderStandard, altWert, altZugabe, type MigrationsKontext } from "../../daten/migration.ts";
import type { SkriptHilfe } from "../../fern/protokoll.ts";
import { Vorschau } from "../../befehle/vorschau.ts";
import { ausserhalbWelt, infoFertig, infoVon, lokaleHuelleFertig } from "../../app/infos.ts";
import { stand as standZaehler, uebernehmen as zustandUebernehmen } from "../../app/zustand.ts";
import { vorgabenMerken } from "../../zustand/einstellungen.ts";
import { hilfspunkte, vorschauListe, vorschauErsetztListe } from "../../app/hilfen.ts";
import { type Handle, type Info, type KernV2, type Vec3 } from "../../kern2/protokoll.ts";
import { mitObjekt, neueId, type SzObjekt } from "../../szene/szene.ts";
import { bvhVon, ersterTreffer } from "../../analyse/bvh.ts";
import type { BewegungErgebnis } from "../../analyse/bewegung.ts";
import { bewegungPruefenAsync } from "../../analyse/bewegung-start.ts";
import { EINS, anwenden, einheit, laenge, mal, matMal, minus, plus } from "../../werkzeuge/mathe.ts";
import { durchmesserAuto, PASSUNG_SPALT, SCHARNIER_START, scharnierPlan, scharnierBauen, type ScharnierQuelle } from "../../werkzeuge/scharniergeometrie.ts";
import { flach } from "../../werkzeuge/merkmale.ts";
import { verdraengtFreigeben } from "../../werkzeuge/werkzeugbau.ts";
import { antwortAnwenden, fragenMitWerten, erzeugerAusfuehrung, kopplungAnwenden, nachjustierbar, erzeugerLaufMerken, startParameter } from "../ablauf.ts";
import { bearbeitbar, erzeugerAnmelden, erzeugerDef, platzierungPruefen } from "../registry.ts";
import { satzFelder, satzAufloesen } from "../satz.ts";
import type { ErzeugerDef, Fragen, Parameter, BauErgebnis, BauOptionen } from "../typen.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
// v2 (F13 D2): spalt ist ein Wert (Passung straff/normal/leicht setzt 0,25/0,3/0,4), dazu Zugabe am Stiftloch,
// kleinster axialer Spalt und Mindestwand; durchmesser/anzahl/laenge/versatz 0 = automatisch
export const SCHARNIER_VERSION = 2;
const SCHEMA = z.object({ durchmesser: z.number().min(0).max(40), anzahl: z.number().int().min(0).max(15), laenge: z.number().min(0), spalt: z.number().min(0.1).max(1.5), versatz: z.number().min(0).max(50), bauart: z.enum(["kegel", "stift"]), stift: z.number(), passung: z.enum(["straff", "normal", "leicht"]), lage: z.enum(["mittig", "anfang", "ende"]), tauschen: z.boolean(), quelle: z.string().meta({ intern: true }), zugabe: z.number().min(-1).max(2), axialMin: z.number().min(0.05).max(2), wand: z.number().min(0.4).max(5) });
export type ScharnierWerte = z.infer<typeof SCHEMA>;
interface QuelleStand { version: 1; situation: "S1" | "S2"; quellen: [ScharnierQuelle, ScharnierQuelle]; brep: [string, string] }
function vorgaben(): ScharnierWerte { return { durchmesser: 0, anzahl: 0, laenge: 0, spalt: SCHARNIER_START.spalt, versatz: 0, bauart: "kegel", stift: SCHARNIER_START.stift, passung: "normal", lage: "mittig", tauschen: false, quelle: "", zugabe: SCHARNIER_START.zugabe, axialMin: SCHARNIER_START.axialMin, wand: SCHARNIER_START.wand }; }
export const SCHARNIER_KOPPLUNG = { passung: Object.fromEntries(Object.entries(PASSUNG_SPALT).map(([k, v]) => [k, { spalt: v }])) };
function quelleLesen(p: ScharnierWerte): QuelleStand {
  if (new TextEncoder().encode(p.quelle).length > 65536) throw new Error("Scharnierpaar-Basis über 64 KiB – Geometrie vereinfachen");
  const q = JSON.parse(p.quelle) as QuelleStand;
  if (!q || q.version !== 1 || !["S1", "S2"].includes(q.situation) || !Array.isArray(q.quellen) || q.quellen.length !== 2 || !Array.isArray(q.brep) || q.brep.length !== 2 || !q.brep.every(s => typeof s === "string" && s.length > 0)) throw new Error("Gespeicherte Scharnierbasis fehlt");
  return q;
}
export function scharnierParameterPlan(p: ScharnierWerte) {
  try {
    const q = quelleLesen(p), qs: [ScharnierQuelle, ScharnierQuelle] = p.tauschen && q.situation === "S1" ? [q.quellen[1], q.quellen[0]] : q.quellen;
    const plan = scharnierPlan({ situation: q.situation, quellen: qs, ...(p.durchmesser > 0 && { durchmesser: p.durchmesser }), ...(p.anzahl > 0 && { anzahl: p.anzahl }), ...(p.laenge > 0 && { laenge: p.laenge }), spalt: p.spalt, ...(p.versatz > 0 && { versatz: p.versatz }), bauart: p.bauart, stift: p.stift, lage: p.lage, zugabe: p.zugabe, axialMin: p.axialMin, wand: p.wand });
    return { ok: true as const, plan: { plan, quelle: q, parameter: p }, info: [{ name: "Lage", wert: `${plan.situation} · Achshöhe ${mm(plan.achse[2])} · Wandspalt ${mm(plan.wandspalt)} mm` }, { name: "Gelenk", wert: `ℓ ${mm(plan.segmentlaenge)} · a ${mm(plan.segmentspalt)} · r_k ${mm(plan.kegelRadius)} · Normalspalt ${mm(plan.spalt)} · Kerbe ${mm(plan.rhoMax + plan.spalt)} mm` }, ...plan.teile.map((t, i) => ({ name: i ? "Klappe" : "Grundteil", wert: t.steg === null ? "Lasche 45°" : `Steg ${mm(t.steg)} mm` }))], hinweise: plan.hinweise };
  } catch (e) { return { ok: false as const, fehler: e instanceof Error ? e.message : String(e) }; }
}
type PlanStand = Extract<ReturnType<typeof scharnierParameterPlan>, { ok: true }>["plan"];
const mm = (n: number) => Number(n.toFixed(3)).toLocaleString("de-DE");
export function scharnierFragen(p: ScharnierWerte): Fragen {
  // F7 §1.2: eine Frage, Maße in der Leiste („8⇥5⏎“, Fern „8 5 _ _“). Jede Feld-Id genau einmal, sonst findet
  // der Rahmen „durchmesser=…“ bzw. die Antwort eines Seitenfelds nicht mehr eindeutig (feldSuchen).
  const felder: Feld[] = [
    { id: "durchmesser", name: "Knöchel-Ø", einheit: "mm", min: 0, max: 40 }, { id: "anzahl", name: "Anzahl", einheit: "×", min: 0, max: 15 }, { id: "laenge", name: "Länge", einheit: "mm", min: 0 }, { id: "spalt", name: "Spalt", einheit: "mm", min: 0.1, max: 1.5, startwert: PASSUNG_SPALT[p.passung] },
    spielFeld("axialMin", "kleinster Spalt axial", SCHARNIER_START.axialMin, 0.05, 2),
    { ...spielFeld("wand", "Mindestwand", SCHARNIER_START.wand, 0.4, 5), abschnitt: "Gelenk" },
    { ...zugabeFeld("loch", p.zugabe), id: "zugabe", name: "Stiftloch (Ø)" },
  ];
  const gruppe = (id: string, name: string, taste: string, optionen: [string, string][]): WahlGruppe => ({ id, name, taste, ort: "seite", optionen: optionen.map(([wert, name]) => ({ wert, name })) });
  const gruppen = [gruppe("bauart", "Bauart", "t", [["kegel", "Print-in-Place"], ["stift", "Stift"]]), { ...gruppe("passung", "Passung", "p", [["straff", "straff"], ["normal", "normal"], ["leicht", "leicht"]]), abschnitt: ABSCHNITT_PASSUNG }, gruppe("lage", "Lage", "a", [["mittig", "mittig"], ["anfang", "Anfang"], ["ende", "Ende"]]), gruppe("aktion", "Bewegung", "b", [["pruefen", "Bewegung prüfen"]])];
  if (p.bauart === "stift") gruppen.push(gruppe("stift", "Stift", "s", [["1.75", "Filament 1,75"], ["3", "Metall 3"]]));
  let s2 = false; try { s2 = quelleLesen(p).situation === "S2"; } catch { /* noch keine Quelle */ }
  if (s2) felder.push({ id: "versatz", name: "Versatz (0 = auto)", ort: "seite", min: 0, max: 50, einheit: "mm", schritt: .1 });
  else gruppen.push(gruppe("tauschen", "Grundteil ⇄ Klappe", "w", [["false", "Grundteil zuerst"], ["true", "Rollen tauschen"]]));
  return { hinweis: "Scharnier – 0 = automatisch, Werte ändern, leeres Enter übernimmt", felder, gruppen };
}

async function bauen(kern: KernV2, st: PlanStand, o: BauOptionen): Promise<BauErgebnis> {
  let basis = await Promise.all(st.quelle.brep.map((text, i) => o.cache.teil(`scharnier-basis-${i}-${text}`, async () => { const h = (await kern.anfrage("lesen", { daten: new TextEncoder().encode(text), format: "brep-text" }, { signal: o.signal })).handle; o.belegen(h); return h; }))) as [Handle, Handle];
  if (st.parameter.tauschen && st.quelle.situation === "S1") basis = [basis[1], basis[0]];
  const b = await scharnierBauen(kern, st.plan, basis, { signal: o.signal, belegen: o.belegen });
  if (st.plan.sollVolumen) for (let i = 0; i < 2; i++) if (Math.abs(b.info[i].volumen - st.plan.sollVolumen[i]) > 1e-4 * st.plan.sollVolumen[i]) throw new Error("Scharnier weicht vom analytischen S2-Sollvolumen ab");
  return { teile: b.koerper.map((handle, i) => ({ handle, rolle: i ? "klappe" : "grundteil", name: i ? "Scharnier Klappe" : "Scharnier Grundteil", anordnung: [...EINS], druckbar: true, druckOben: [0, 0, 1], einheit: "scharnier-paar" })), info: [{ name: "Mindestspalt", wert: `${mm(b.mindestspalt)} mm` }], hinweise: st.plan.hinweise };
}

function weltQuelle(o: Koerper, info: Info, kante: Info["kanten"][number]): ScharnierQuelle {
  const ecken: Vec3[] = [];
  for (const x of [info.min[0], info.max[0]]) for (const y of [info.min[1], info.max[1]]) for (const z of [info.min[2], info.max[2]]) ecken.push(anwenden(o.platzierung, [x, y, z]));
  return { id: o.id, quader: info.flaechen.length === 6 && Math.abs(info.volumen - (Math.max(...ecken.map(p => p[0])) - Math.min(...ecken.map(p => p[0]))) * (Math.max(...ecken.map(p => p[1])) - Math.min(...ecken.map(p => p[1]))) * (Math.max(...ecken.map(p => p[2])) - Math.min(...ecken.map(p => p[2])))) < 1e-4 * info.volumen, gesperrt: o.gesperrt, min: [0, 1, 2].map(k => Math.min(...ecken.map(p => p[k]))) as Vec3, max: [0, 1, 2].map(k => Math.max(...ecken.map(p => p[k]))) as Vec3, kante: { typ: kante.typ, a: anwenden(o.platzierung, kante.a), b: anwenden(o.platzierung, kante.b) } };
}
async function quelleFinden(k: Kontext): Promise<{ quelle: QuelleStand; objekte: [Koerper, Koerper] }> {
  const z = k.zustand(), kanten = z.auswahl.teile;
  if (kanten.length < 1 || kanten.length > 2 || kanten.some(t => t.art !== "kante")) throw new Error("Scharnierkante(n) wählen: zwei Kanten (aufgeklappt) oder eine Kante, auf der die Klappe liegt – Taste 3, Umschalt-Klick");
  const lesen = async (id: string, tag: number) => {
    const o = z.szene.objekte.get(id); if (o?.art !== "koerper") throw new Error("Kante eines Volumenkörpers wählen");
    if (o.gesperrt) throw new Error("Körper ist gesperrt");
    const sperre = platzierungPruefen(o.platzierung); if (sperre) throw new Error(sperre.grund);
    const info = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
    const edge = info.kanten.find(e => e.tag === tag); if (!edge || edge.typ !== "linie") throw new Error("Gerade Scharnierkante wählen");
    return { o, q: weltQuelle(o, info, edge) };
  };
  const first = await lesen(kanten[0].objekt, kanten[0].tag); let second;
  if (kanten.length === 2) second = await lesen(kanten[1].objekt, kanten[1].tag);
  else {
    const treffer: Awaited<ReturnType<typeof lesen>>[] = [];
    for (const o of z.szene.objekte.values()) if (o.art === "koerper" && o.id !== first.o.id && o.sichtbar) {
      // 1.1: Körper, deren Hülle die Kante nicht erreicht, ohne volle Info übergehen
      const b = lokaleHuelleFertig(o.handle) ?? (await infoVon(o.handle));
      if (ausserhalbWelt(b, o.platzierung, [first.q.kante.a, first.q.kante.b], 0.05)) continue;
      const info = infoFertig(o.handle) ?? (await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal }));
      for (const edge of info.kanten) if (edge.typ === "linie") {
        const q = weltQuelle(o, info, edge), a = first.q.kante, b = q.kante;
        if (Math.min(Math.max(laenge(minus(a.a, b.a)), laenge(minus(a.b, b.b))), Math.max(laenge(minus(a.a, b.b)), laenge(minus(a.b, b.a)))) < .05) treffer.push(await lesen(o.id, edge.tag));
      }
    }
    if (treffer.length !== 1) throw new Error("S2: keine eindeutige deckungsgleiche Klappenkante gefunden"); second = treffer[0];
  }
  let paar = [first, second] as [typeof first, typeof first];
  const ea = first.q.kante, eb = second.q.kante;
  const deckung = Math.min(Math.max(laenge(minus(ea.a, eb.a)), laenge(minus(ea.b, eb.b))), Math.max(laenge(minus(ea.a, eb.b)), laenge(minus(ea.b, eb.a)))) < .05;
  const situation = kanten.length === 1 || deckung ? "S2" : "S1";
  if (situation === "S2" && first.q.max[2] > second.q.max[2]) paar = [second, first];
  // Oberkantenprüfung am tatsächlichen Netz, nicht allein an der Hüllbox. S2: die obere Kante ist die Unterkante der Klappe.
  for (const [i, { o, q }] of paar.entries()) {
    const dir = einheit(minus(q.kante.b, q.kante.a)), m = mal(plus(q.kante.a, q.kante.b), .5);
    let seite = minus(mal(plus(q.min, q.max), .5), m); seite = minus(seite, mal(dir, seite[0] * dir[0] + seite[1] * dir[1] + seite[2] * dir[2])); seite[2] = 0; seite = einheit(seite);
    const bvh = await bvhVon(k.kern, o.handle, { matrix: o.platzierung, signal: k.signal });
    const hoch = situation === "S2" && i === 1;
    const start = plus(plus(m, mal(seite, .3)), [0, 0, hoch ? -.05 : .05]);
    const treffer = ersterTreffer(bvh, start, [0, 0, hoch ? 1 : -1], { tMax: .2 });
    if (!treffer || Math.abs(treffer.t - .05) > .02) throw new Error("Kante ist keine Oberkante zur Gegenseite");
    const gegen = ersterTreffer(bvh, start, [0, 0, hoch ? -1 : 1], { tMax: Infinity });
    if (gegen) throw new Error("Über der Scharnierkante liegt weiteres Material");
  }
  const brep: string[] = [];
  for (const { o } of paar) {
    const h = (await k.kern.anfrage("einbacken", { handle: o.handle, matrix: o.platzierung }, { signal: k.signal })).handle; k.belegen(h);
    brep.push(new TextDecoder().decode((await k.kern.anfrage("schreiben", { handle: h, format: "brep-text" }, { signal: k.signal })).daten));
    await verdraengtFreigeben(k, [h]);
  }
  return { quelle: { version: 1, situation, quellen: paar.map(p => p.q) as [ScharnierQuelle, ScharnierQuelle], brep: brep as [string, string] }, objekte: paar.map(p => p.o) as [Koerper, Koerper] };
}

export async function scharnierAusfuehrung(k: Kontext, optionen: { bearbeite?: string; setzen?: Parameter } = {}): Promise<void> {
  const par = k.parameter as { bearbeite?: string; id?: string; setzen?: Parameter } | undefined;
  const id = optionen.bearbeite ?? par?.bearbeite ?? par?.id;
  const setzen = optionen.setzen ?? par?.setzen;
  const z = k.zustand(), gewaehlt = z.szene.objekte.get(id ?? z.auswahl.objekte[0]);
  let objekte: [Koerper, Koerper], p: ScharnierWerte, matrix = [...EINS];
  try {
    if (gewaehlt?.art === "koerper" && gewaehlt.erzeuger?.art === "scharnier") {
      const b = bearbeitbar(gewaehlt, "scharnier"); if (!b.ok) throw new Error(b.grund);
      const satz = satzAufloesen(z.szene, gewaehlt.id);
      if (satz.mitglieder.length !== 2 || satz.fehlend.length || satz.flach.length || satz.mehrdeutig.length) throw new Error("Scharnierpaar ist unvollständig oder direkt bearbeitet – beide Partner erforderlich");
      objekte = [satz.mitglieder.find(o => o.erzeuger!.satz!.rolle === "grundteil")!, satz.mitglieder.find(o => o.erzeuger!.satz!.rolle === "klappe")!];
      if (objekte.some(o => !o || o.gesperrt || platzierungPruefen(o.platzierung))) throw new Error("Scharnierpartner ist gesperrt oder skaliert");
      matrix = [...objekte[0].platzierung];
      if (objekte[1].platzierung.some((x, i) => Math.abs(x - matrix[i]) > 1e-8)) throw new Error("Paar wurde einzeln verschoben – zuerst gemeinsame Drucklage wiederherstellen");
      p = SCHEMA.parse(b.p);
      const quelle = quelleLesen(p);
      const quellIds = quelle.quellen.map(q => q.id);
      if (!objekte.every(o => quellIds.includes(o.id))) throw new Error("Dupliziertes Scharnierpaar: gespeicherte Quelle gehört nicht zu diesen Partnern");
    } else {
      const q = await quelleFinden(k); objekte = q.objekte; p = { ...startParameter(SCHARNIER) as ScharnierWerte, quelle: JSON.stringify(q.quelle) };
    }
    if (setzen) p = SCHEMA.parse(kopplungAnwenden(SCHARNIER, p, setzen));
  } catch (e) { k.ablehnen(e instanceof Error ? e.message : String(e)); return; }
  const startAuswahl = k.zustand().auswahl;
  const vorherParameter = JSON.stringify(p);
  const editId = gewaehlt?.id;
  const vorig = gewaehlt?.art === "koerper" && gewaehlt.erzeuger?.art === "scharnier" && k.quelle === "nutzer" ? nachjustierbar(k.zustand(), "scharnier", editId) : null;
  const { werkzeugbauFuer } = await import("../../werkzeuge/werkzeugbau.ts");
  const wb = werkzeugbauFuer(k);
  type VorschauBau = { bau: BauErgebnis; eigene: Handle[] };
  const bauenStand = async (st: PlanStand): Promise<VorschauBau> => {
    const session = wb.sitzung(), eigene: Handle[] = [];
    try { return { bau: await bauen(k.kern, st, { signal: k.signal, cache: session, belegen: h => { eigene.push(h); k.belegen(h); } }), eigene }; }
    catch (e) { await verdraengtFreigeben(k, eigene); throw e; } finally { session.abgeben(); }
  };
  const v = new Vorschau<PlanStand, VorschauBau>(bauenStand, b => { void verdraengtFreigeben(k, b.eigene); });
  let ende = false, timer: ReturnType<typeof setTimeout> | undefined, bewegung: BewegungErgebnis | null = null;
  v.onAenderung = s => { if (ende || k.signal.aborted) return; if (s.ergebnis && !s.veraltet) { vorschauListe.value = s.ergebnis.bau.teile.map(t => ({ handle: t.handle, matrix, stil: "vorschau" })); vorschauErsetztListe.value = objekte.map(o => o.id); } };
  k.amEnde(() => { ende = true; clearTimeout(timer); v.verwerfen(); vorschauListe.value = []; vorschauErsetztListe.value = []; hilfspunkte.value = []; });
  // F7 §1.4: schließt die Bewegung schon vor Ziel − 0,5°, ist der Berührpunkt (Weltlage des Paars) der Anschlag
  const anschlag = (b: BewegungErgebnis | null) => b?.kontakt && b.bis < b.ziel - .5 ? anwenden(matrix, b.kontakt) : null;
  const ortText = (p: Vec3) => `x ${mm(p[0])} · y ${mm(p[1])} · z ${mm(p[2])}`;
  let r = scharnierParameterPlan(p); if (!r.ok) { k.ablehnen(r.fehler); return; }
  let st = r.plan;
  const planen = (neu: ScharnierWerte) => { const rr = scharnierParameterPlan(neu); if (!rr.ok) { k.ablehnen(rr.fehler); return false; } p = neu; r = rr; st = rr.plan; bewegung = null; hilfspunkte.value = []; clearTimeout(timer); timer = setTimeout(() => { if (!ende) v.setze(st); }, 200); return true; };
  v.setze(st);
  const bauHolen = async () => { clearTimeout(timer); await v.untaetig(); if (!v.passtZu(st)) { v.setze(st); await v.untaetig(); } const s = v.zustand; if (s.fehler) throw s.fehler; if (!s.ergebnis) throw new Error("Keine gültige Scharniervorschau"); return s.ergebnis; };
  const bewegungMessen = async (b: VorschauBau) => {
    const [a, c] = await Promise.all(b.bau.teile.map(t => k.kern.anfrage("tessellieren", { handle: t.handle, qualitaet: "export" }, { signal: k.signal })));
    return bewegungPruefenAsync({ grund: a, klappe: c, achse: st.plan.achse, richtung: st.plan.richtung, spalt: st.plan.spalt, drehsinn: st.plan.drehsinn, rueckwaerts: -90, signal: k.signal });
  };
  for (;;) {
    const f = fragenMitWerten(scharnierFragen(p), p);
    const a = setzen ? { art: "fertig" as const } : await k.frage({ ...f, hinweis: f.hinweis ?? "Scharnier", punkt: false, fertigErlaubt: true, info: [...(r.ok ? r.info : []), { name: "Bewegung", wert: bewegung ? `${mm(bewegung.von)}° … ${mm(bewegung.bis)}° · kleinster Spalt ${mm(bewegung.kleinsterSpalt)} mm${anschlag(bewegung) ? ` · Anschlag bei ${ortText(anschlag(bewegung)!)}` : ""}` : "nicht geprüft" }, ...(v.zustand.fehler ? [{ name: "Vorschau", wert: v.zustand.fehler.message }] : []), ...st.plan.hinweise.map(wert => ({ wert }))], beiEingabe: werte => { const antwort = antwortAnwenden(SCHARNIER, scharnierFragen(p), p, { art: "werte", werte: werte.map((v, i) => v ?? Number(p[(f.felder[i]?.id ?? "") as keyof ScharnierWerte])) }); if (antwort.ok) planen(antwort.p as ScharnierWerte); } });
    if (a.art === "wahl" && a.gruppe === "aktion") { try { bewegung = await bewegungMessen(await bauHolen()); const pk = anschlag(bewegung); hilfspunkte.value = pk ? [pk] : []; } catch (e) { k.ablehnen(String(e)); } continue; }
    if (a.art !== "fertig") {
      // Zahl-/Schaltergruppen werden vom Rahmen als Text geliefert.
      let antwort = a;
      if (a.art === "wahl" && (a.gruppe === "stift" || a.gruppe === "tauschen")) {
        planen(SCHEMA.parse({ ...p, [a.gruppe]: a.gruppe === "stift" ? Number(a.wert) : a.wert === "true" })); continue;
      }
      const rr = antwortAnwenden(SCHARNIER, scharnierFragen(p), p, antwort); if (!rr.ok) { k.ablehnen(rr.grund); continue; } planen(rr.p as ScharnierWerte); continue;
    }
    try {
      if (gewaehlt?.art === "koerper" && gewaehlt.erzeuger?.art === "scharnier" && JSON.stringify(p) === vorherParameter && !setzen) return;
      if (objekte.some(o => k.zustand().szene.objekte.get(o.id) !== o)) throw new Error("Scharnierkörper während der Berechnung geändert – neu starten");
      const b = await bauHolen(); bewegung ??= await bewegungMessen(b);
      if (bewegung.kleinsterSpalt < .95 * st.plan.spalt - 1e-6) throw new Error("Teile überschneiden sich in der Ausgangslage oder unterschreiten den Mindestspalt");
      const keep = v.uebernehmen()!; const satzId = objekte[0].erzeuger?.satz?.id ?? neueId("s"), einheit = objekte[0].einheit ?? neueId("e");
      // Rollen dürfen getauscht werden; die Original-Ids kommen aus dem geometrischen Plan.
      const ids = st.plan.teile.map(t => t.id), sf = satzFelder(ids.map((id, i) => ({ id, rolle: i ? "klappe" : "grundteil" })), satzId);
      let sz = k.zustand().szene;
      for (let i = 0; i < 2; i++) {
        const alt = objekte.find(o => o.id === ids[i])!;
        const vorlage = alt.erzeuger?.art === "scharnier" ? alt : flach({ ...alt, platzierung: matMal(st.plan.teile[i].druckMatrix, alt.platzierung) }, { handle: keep.bau.teile[i].handle, platzierung: EINS });
        const { basisHandle: _basis, merkmale: _merkmale, erzeuger: _erzeuger, ...rest } = vorlage;
        sz = mitObjekt(sz, { ...rest, handle: keep.bau.teile[i].handle, platzierung: matrix, flaechenFarben: [], einheit, druckOben: [0, 0, 1], erzeuger: { art: "scharnier", version: SCHARNIER_VERSION, parameter: p, satz: sf.get(ids[i])! } });
      }
      // BREP-Neubau erzeugt neue Tags: abhängige Maße können nicht weiter auf alte Flächen zeigen.
      sz = { ...sz, objekte: new Map([...sz.objekte].filter(([, o]) => o.art !== "mass" || !o.ziele.some(z => ids.includes(z.objekt) && z.tag !== undefined))) };
      const vorher = k.zustand(), neu = { szene: sz, auswahl: { objekte: ids, teile: [] } };
      const name = `Scharnier (${st.plan.anzahl} Knöchel, Ø ${mm(st.plan.durchmesser)})`;
      if (vorig && nachjustierbar(vorher, "scharnier", editId) === vorig && !k.signal.aborted) zustandUebernehmen(vorig.name, neu, false, { ersetzen: true });
      else k.uebernehmen(name, neu);
      k.daten?.({bewegung:{min:bewegung.von,max:bewegung.bis},spalt:st.plan.spalt,knoechel:st.plan.anzahl});
      erzeugerLaufMerken(k.quelle === "nutzer" ? { art: "scharnier", befehl: SCHARNIER.befehl, name: vorig?.name ?? name, zustand: k.zustand(), stand: standZaehler.peek(), vorher: vorig?.vorher ?? vorher, ids, parameter: { ...p }, auswahl: startAuswahl } : null);
      vorgabenMerken(SCHARNIER.befehl, { ...p, quelle: "" });
      await verdraengtFreigeben(k, keep.eigene.filter(h => !keep.bau.teile.some(t => t.handle === h)));
      const pk = anschlag(bewegung), rest = `Mindestspalt ${mm(bewegung.kleinsterSpalt)} mm · ${st.plan.hinweise.join(" · ")}`;
      meldung.value = pk ? { text: `Schließt nur bis ${mm(bewegung.bis)}° – Anschlag bei ${ortText(pk)} · ${rest}`, art: "warnung", punkt: pk } : { text: `Öffnet ${mm(bewegung.von)}° … ${mm(bewegung.bis)}° · ${rest}`, art: "info" };
      return;
    } catch (e) { if (k.signal.aborted) throw e; if (setzen) throw e; k.ablehnen(e instanceof Error ? e.message : String(e)); }
  }
}

export const SCHARNIER: ErzeugerDef<ScharnierWerte, PlanStand> = { art: "scharnier", version: SCHARNIER_VERSION, befehl: "druck.scharnier", name: "Scharnier", schema: SCHEMA, vorgaben, migrieren: scharnierMigrieren, kopplung: SCHARNIER_KOPPLUNG, plan: scharnierParameterPlan, bauen, fragen: p => scharnierFragen(p), ausfuehren: scharnierAusfuehrung, mehrteilVorschau: true };

// ── Migration v1 → v2 (F13 §D2) ──────────────────────────────────────────────────────────────────────────────
// spalt 0 → passung.scharnierSpalt · f (straff 0,85 · normal 1 · leicht 1,3); zugabe ← zugabe.bohrung; axialMin ←
// 2 · Schicht; wand ← minWand „wie gebaut“ (Kegelradius, Einbindung); durchmesser 0 → die alte Vorgabe, wenn die neue
// Auto-Regel anders rechnet (0,5er-Düse 8, 1,0er-Düse 12).
export function scharnierMigrieren(alt: Parameter, _von: number, k?: MigrationsKontext): Parameter {
  const zahl = (x: unknown, sonst: number) => (typeof x === "number" && Number.isFinite(x) ? x : sonst);
  const f = ({ straff: 0.85, normal: 1, leicht: 1.3 } as Record<string, number>)[String(alt.passung)] ?? 1;
  const r = altRasterOderStandard(k);
  const wand = altWert(k, "minWand", SCHARNIER_START.wand);
  const glatt = (x: number) => Math.round(x * 1e9) / 1e9;
  const neu: Parameter = {
    ...alt,
    spalt: zahl(alt.spalt, 0) > 0 ? zahl(alt.spalt, SCHARNIER_START.spalt) : glatt(altWert(k, "passung.scharnierSpalt", SCHARNIER_START.spalt) * f),
    zugabe: altZugabe(k, "bohrung", SCHARNIER_START.zugabe),
    axialMin: glatt(2 * r.schicht),
    wand,
  };
  if (zahl(alt.durchmesser, 0) === 0) {
    const vorgabeAlt = altWert(k, "scharnier.durchmesserVorgabe", 6);
    const dAlt = Math.max(vorgabeAlt, 2 * (wand + Math.max(1.5, wand)));
    if (Math.abs(dAlt - durchmesserAuto(wand)) > 1e-9) neu.durchmesser = dAlt;
  }
  return neu;
}
// Analytische S2-Kiste 60×40×30 und Deckel 60×40×4; ν liegt außerhalb des
// Freiraums. Cavalieri-Flächen für Trapez/Steg und geschnittene Dreiecke, dazu Kegel.
// Startwerte: Mindestwand 0,9 → Kegelradius r_k = 4 − 0,9 = 3,1; Stiftloch (1,75 + 0,2)/2 = 0,975 bzw. mit Stiftspiel 0,05
// (1,75 + 0,25)/2 = 1,0; axialer Spalt aufrunden(max(0,35·√2; 0,4); 0,05) = 0,5 → ℓ = (50 − 4·0,5)/5 = 9,6
// Startwerte (F13): Spalt 0,3 (Passung normal), Segmentspalt aufrunden(max(0,3·√2; 0,4); 0,05) = 0,45, Wand 0,9 →
// r_k = 4 − 0,9 = 3,1, ℓ = (50 − 4 · 0,45)/5 = 9,64, Versatz ν = ρ + Spalt + 0,5 = 4√2 + 0,8; Stiftlöcher
// r_A = (1,75 + 0,2)/2 = 0,975, r_B = r_A + 0,025 = 1
function hauptBeispielSoll(bauart: "kegel" | "stift") {
  const R = 4, rk = 3.1, ell = (50 - 4 * .45) / 5, nu = 4 * Math.SQRT2 + .3 + .5, bs = 4 / Math.SQRT2;
  const a = (5 * Math.PI / 8 + .5) * R ** 2 + Math.SQRT2 * R * nu + nu ** 2 / 2;
  const b = (3 * Math.PI / 4 - .5) * R ** 2 + 30 * bs + 4 * nu - 8;
  let volumen = 60 * 40 * 34 + 3 * ell * a + 2 * ell * b;
  if (bauart === "kegel") volumen += 4 * (Math.PI / 3 * .8 * rk ** 3 * (1 + .2 + .2 ** 2) - Math.PI / 3 * rk ** 3);
  else volumen -= ell * (3 * Math.PI / 4 + 1) * (3 * 0.975 ** 2 + 2 * 1 ** 2);
  return { neu: 0, geaendert: 2, volumen, min: [0, -2 * nu - 40, 0] as Vec3, max: [60, 40, 30] as Vec3 };
}
export const SCHARNIER_SKRIPT: SkriptHilfe = {
  ablauf: ["Eine oder zwei gerade Körperkanten wählen (Taste 3).", "Knöchel-Ø, Anzahl, Länge, Spalt in der Leiste („8 5 _ _“); Ø/Anzahl/Länge 0 = automatisch. bauart=kegel|stift, stift=1.75|3, passung=straff|normal|leicht (setzt den Spalt 0,25/0,3/0,4), lage=mittig|anfang|ende, versatz=… (nur S2); Felder zugabe (Stiftloch, 0,2), axialMin (0,4), wand (0,9).", "Leeres Enter / fertig übernimmt beide Körper gemeinsam; Esc verwirft die Vorschau."],
  hinweise: ["Zwei Kanten = aufgeklappt (S1); eine deckungsgleiche Kante = geschlossen (S2).", "Paar im Slicer nicht neu anordnen. Umschalt+E bearbeitet beide Partner gemeinsam.", "Bewegung prüft physische Kollision; ≥ 0,95·g gilt ausschließlich in der Ausgangslage (kleinster Spalt)."],
  beispiele: (["kegel", "stift"] as const).map(bauart => ({
    aufbau: [{ id: "koerper.quader", antworten: ["@0,0,0", "60 40", "30"] }, { id: "koerper.quader", antworten: ["@0,0,0", "60 40", "4"] }, { id: "transform.verschieben", antworten: ["_ _ 30"] }],
    teile: { art: "kante", filter: { typ: "linie", z: 30, extrem: "vorne" } },
    antworten: ["8 5 50 0.3", `bauart=${bauart}`, "passung=normal", "lage=mittig", ...(bauart === "stift" ? ["stift=1.75"] : []), "fertig"],
    ergebnis: `S2: Kiste 60×40×30 / Deckel 60×40×4 mit fünf Knöcheln Ø 8, ${bauart === "kegel" ? "Kegel-PiP" : "Filamentstift 1,75"}; beide Partner geändert`, erwartet: hauptBeispielSoll(bauart),
  })),
};

export function scharnierAnmelden(): void {
  if (!erzeugerDef(SCHARNIER.art)) erzeugerAnmelden(SCHARNIER);
  ausfuehrungSetzen(SCHARNIER.befehl, erzeugerAusfuehrung(SCHARNIER));
  skriptSetzen(SCHARNIER.befehl, SCHARNIER_SKRIPT);
}
