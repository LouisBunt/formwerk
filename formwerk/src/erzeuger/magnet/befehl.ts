// Taschen in vorhandenen Körpern. Einstieg über den Erzeuger-Rahmen und atomare Paar-Bearbeitung;
// Vorgänger-Erzeuger werden wie bei Bohrung aufgelöst, ihre fertige Geometrie bleibt als Basis erhalten.
import { z } from "zod";
import { type Befehl, type Feld, type Kontext, meldung, type Punkt, spielFeld, Vorschau } from "../../api/befehl.ts";
import { type Abmelden, registriere } from "../../api/plugin.ts";
import { stand as standZaehler, uebernehmen as zustandUebernehmen, vorschauErsetztListe, vorschauListe, zustand } from "../../api/app.ts";
import { MAGNETE, MAGNET_IDS, eigenerMagnet } from "../../daten/magnete.ts";
import { type MigrationsKontext, vorgabenMerken } from "../../api/daten.ts";
import { type Ebene, type Handle, type Vec3, verdraengtFreigeben } from "../../api/kern.ts";
import { type Koerper, KoerperCache, ortAusPunkt } from "../../api/geometrie.ts";
import { anwenden, aufEbene, ausEbene, einheit, EINS, invers, mal, minus, plus, punkt, richtungAnwenden } from "../../api/mathe.ts";
import { DECKE_START, LUFT_START, magnetPlan, MAGNET_ARTEN, type MagnetArt, type MagnetPlan, SPIEL_START, WAND_START } from "../../werkzeuge/magnetplan.ts";
import { geometrieErsetzen, merkmaleSperre, mitObjekt, neueId, ohneObjekte } from "../../api/szene.ts";
import { antwortAnwenden, bearbeitbar, erzeugerAusfuehrung, type ErzeugerDef, erzeugerLaufMerken, type Fragen, fragenMitWerten, kopplungAnwenden, nachjustierbar, type Parameter, platzierungPruefen, startParameter } from "../../api/erzeuger.ts";
import { magnetBauen, type MagnetBau } from "./bauen.ts";
import { MAGNET_SKRIPT } from "./skript.ts";
import { gebiet, tr } from "../../api/sprache.ts";

export const MAGNET_BEFEHL = "druck.magnet";
export const MAGNET_KATALOG: Befehl = {
  id: MAGNET_BEFEHL, typ: "werkzeug", kategorie: "verbinden", kontext: { rang: 28, wenn: ["eben"] }, name: tr("Magnettaschen"), leistenName: tr("Magnet\u00adtaschen"), gruppe: "erzeuger", symbol: "⊙",
  alltag: tr("Platz für Magnete"), suchbegriffe: ["magnet", "magnetverschluss", "scheibenmagnet", "einlage"],
  beschreibung: tr("Offene oder eingeschlossene Magnettaschen mit Druckpause in bestehende Körper setzen und ändern"),
};
const V = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const QUELLEN = z.array(z.object({ id: z.string(), orte: z.array(V).min(1).max(100), normale: V, flaeche: z.number(), punkt: V, x: V, innen: z.boolean() })).max(2);
type Quelle = z.infer<typeof QUELLEN>[number];
// v2 (druckerfrei): Spiel (auf den Ø), Luft über dem Magneten und Decke statt Drucker/Material/Profil und
// „Abdeckung in Schichten“; je Seite A/B eigene Spiel- und Luftwerte (die Art setzt sie auf ihren Startwert)
export const MAGNET_VERSION = 2;
const spielZahl = z.number().finite().min(-0.5).max(2), luftZahl = z.number().finite().min(0).max(3);
const SCHEMA = z.object({
  g: z.string().refine(g => g === "eigen" || !!MAGNETE[g], tr("Magnetgröße unbekannt")), t: z.enum(MAGNET_ARTEN), tB: z.enum(MAGNET_ARTEN),
  a: z.enum(["klicks", "ecken"]), sockel: z.enum(["aus", "auto"]), u: z.enum(["keins", "magnet"]),
  d: z.number().finite().min(2).max(30), h: z.number().finite().min(1).max(10),
  spiel: spielZahl, luft: luftZahl, spielB: spielZahl, luftB: luftZahl, decke: z.number().finite().min(0.2).max(5), wand: z.number().finite().min(0.4).max(5),
  druckB: z.enum(["umgedreht", "wie"]).default("umgedreht"),
  quellen: z.string().max(64000).refine(s => { try { return QUELLEN.safeParse(JSON.parse(s)).success; } catch { return false; } }, tr("Magnetorte ungültig")),
});
export type MagnetWerte = z.infer<typeof SCHEMA>;
const mm = (x: number) => Number(x.toFixed(3)).toLocaleString(gebiet());
function vorgaben(): MagnetWerte {
  return { g: "8x3", t: "eingeschlossen", tB: "eingeschlossen", a: "klicks", sockel: "aus", u: "keins", d: 8, h: 3, spiel: SPIEL_START.eingeschlossen, luft: LUFT_START.eingeschlossen, spielB: SPIEL_START.eingeschlossen, luftB: LUFT_START.eingeschlossen, decke: DECKE_START, wand: WAND_START, quellen: "[]", druckB: "umgedreht" };
}
// Die Art setzt Spiel und Luft ihrer Seite auf den Startwert (danach frei änderbar)
const startJeArt = (spiel: string, luft: string) => Object.fromEntries(MAGNET_ARTEN.map(a => [a, { [spiel]: SPIEL_START[a], [luft]: LUFT_START[a] }]));
export const MAGNET_KOPPLUNG = { t: startJeArt("spiel", "luft"), tB: startJeArt("spielB", "luftB") };
export function magnetFragen(p: MagnetWerte): Fragen {
  const wahl = (id: string, name: string, optionen: { wert: string; name: string }[], taste?: string) => ({ id, name, optionen, ...(taste && { taste }), ort: "seite" as const });
  const felder: Feld[] = [
    spielFeld("spiel", tr("Spiel A (Ø)"), SPIEL_START[p.t], -0.5, 2),
    spielFeld("luft", p.t === "eingeschlossen" ? tr("Luft A über Magnet + Toleranz") : tr("Luft A über dem Magneten"), LUFT_START[p.t], 0, 3),
  ];
  if (p.u === "magnet") felder.push(spielFeld("spielB", tr("Spiel B (Ø)"), SPIEL_START[p.tB], -0.5, 2), spielFeld("luftB", tr("Luft B"), LUFT_START[p.tB], 0, 3));
  if (p.t === "eingeschlossen" || (p.u === "magnet" && p.tB === "eingeschlossen")) felder.push(spielFeld("decke", tr("Decke über der Tasche"), DECKE_START, 0.2, 5));
  felder.push({ id: "wand", name: tr("Mindestwand (Ecken, Sockel)"), ort: "seite", abschnitt: tr("Tasche"), einheit: "mm", min: 0.4, max: 5, schritt: 0.05, startwert: WAND_START });
  if (p.g === "eigen") felder.push({ id: "d", name: "Magnet-Ø", ort: "seite", min: 2, max: 30, einheit: "mm" }, { id: "h", name: tr("Magnethöhe"), ort: "seite", min: 1, max: 10, einheit: "mm" });
  const arten = MAGNET_ARTEN.map(wert => ({ wert, name: wert }));
  return { felder, gruppen: [
    wahl("g", tr("Magnet"), [...MAGNET_IDS.map(wert => ({ wert, name: MAGNETE[wert].name })), { wert: "eigen", name: tr("Eigene Größe") }], "g"),
    wahl("t", tr("Art A"), arten, "t"), wahl("a", tr("Anordnung"), [{ wert: "klicks", name: tr("Klicks") }, { wert: "ecken", name: tr("Ecken") }], "a"),
    wahl("sockel", tr("Sockel"), [{ wert: "aus", name: tr("aus") }, { wert: "auto", name: "auto" }], "o"),
    wahl("u", tr("Gegenstück"), [{ wert: "keins", name: tr("keins") }, { wert: "magnet", name: tr("Magnet") }], "u"),
    ...(p.u === "magnet" ? [wahl("tB", tr("Art B"), arten), wahl("druckB", tr("Druckstellung B"), [{ wert: "umgedreht", name: tr("umgedreht") }, { wert: "wie", name: tr("wie jetzt") }])] : []),
  ] };
}
const quellenAus = (p: MagnetWerte) => QUELLEN.parse(JSON.parse(p.quellen));
const magnetAus = (p: MagnetWerte) => p.g === "eigen" ? eigenerMagnet(p.d, p.h) : MAGNETE[p.g];
function sperre(o: Koerper): string | null {
  if (o.gesperrt) return tr("Körper ist gesperrt");
  const m = platzierungPruefen(o.platzierung) ?? merkmaleSperre(o);
  if (m) return m.grund;
  if (o.erzeuger) { const b = bearbeitbar(o); if (!b.ok) return b.grund; }
  return null;
}
async function quelle(k: Kontext, cache: KoerperCache, p: Punkt, ziel?: string): Promise<Quelle> {
  const r = await ortAusPunkt(k, cache, p, ziel);
  if ("grund" in r) throw new Error(r.grund);
  const s = sperre(r.ziel); if (s) throw new Error(s);
  const info = await cache.info(r.ziel.handle), f = info.flaechen.find(f => f.tag === r.ort.flaeche);
  if (!f?.ebene) throw new Error(tr("Magnettaschen nur auf ebenen Flächen"));
  const nWelt = einheit(richtungAnwenden(r.ziel.platzierung, f.ebene.normale));
  if (Math.abs(nWelt[2]) < Math.cos(Math.PI / 180)) throw new Error(tr("Magnettaschen im MVP nur auf waagrechten ebenen Flächen"));
  return { id: r.ziel.id, orte: [r.ort.sys.ursprung], normale: f.ebene.normale, flaeche: f.tag, punkt: r.ort.sys.ursprung, x: f.ebene.xRichtung, innen: false };
}
function koerper(k: Pick<Kontext, "zustand">, q: Quelle): Koerper {
  const o = k.zustand().szene.objekte.get(q.id);
  if (o?.art !== "koerper") throw new Error(tr("Magnet-Zielkörper nicht mehr vorhanden"));
  const s = sperre(o); if (s) throw new Error(s);
  return o;
}
async function ecken(k: Pick<Kontext, "zustand" | "kern" | "signal">, q: Quelle, p: MagnetWerte): Promise<Quelle> {
  const o = koerper(k, q), n = await k.kern.anfrage("tessellieren", { handle: o.erzeuger?.art === "magnet" ? o.basisHandle ?? o.handle : o.handle, qualitaet: "export" }, { signal: k.signal });
  const e: Ebene = { ursprung: q.punkt, normale: q.normale, xRichtung: q.x };
  const ps: [number, number][] = [];
  for (let i = 0; i < n.positionen.length; i += 3) {
    const p: Vec3 = [n.positionen[i], n.positionen[i + 1], n.positionen[i + 2]];
    if (Math.abs(punkt(minus(p, q.punkt), q.normale)) < .001) ps.push(aufEbene(e, p));
  }
  if (!ps.length) throw new Error(tr("Keine ebene Bezugsfläche gefunden"));
  const m = magnetAus(p), r = (m.d + p.spiel) / 2 + p.wand;
  const xmin = Math.min(...ps.map(p => p[0])) + r, xmax = Math.max(...ps.map(p => p[0])) - r;
  const ymin = Math.min(...ps.map(p => p[1])) + r, ymax = Math.max(...ps.map(p => p[1])) - r;
  if (xmax - xmin < 2 * r || ymax - ymin < 2 * r) throw new Error(tr("Fläche zu klein für vier getrennte Magnettaschen mit Mindestwand"));
  return { ...q, orte: [[xmin, ymin], [xmax, ymin], [xmax, ymax], [xmin, ymax]].map(([u, v]) => ausEbene(e, u, v)) };
}
async function gegenquelle(k: Kontext, cache: KoerperCache, p: Punkt, a: Quelle): Promise<Quelle> {
  const b = await quelle(k, cache, p);
  if (a.id === b.id) throw new Error(tr("Gegenstück muss ein anderer Körper sein"));
  const ao = koerper(k, a), bo = koerper(k, b), n = einheit(richtungAnwenden(ao.platzierung, a.normale));
  const bn = einheit(richtungAnwenden(bo.platzierung, b.normale));
  if (punkt(n, bn) > -Math.cos(2 * Math.PI / 180)) throw new Error(tr("Gegenflächen müssen parallel auf ±2° sein"));
  const bp = anwenden(bo.platzierung, b.punkt), bi = invers(bo.platzierung);
  const orte = a.orte.map(p => {
    const ap = anwenden(ao.platzierung, p), d = punkt(minus(bp, ap), bn) / punkt(n, bn);
    if (d < -.001 || d > 5) throw new Error(tr("Spalt zum Gegenstück muss zwischen 0 und 5 mm liegen"));
    return anwenden(bi, plus(ap, mal(n, d)));
  });
  return { ...b, innen: true, orte };
}
interface Stand { p: MagnetWerte; teile: { q: Quelle; ziel: Koerper; bau: MagnetBau; plan: MagnetPlan }[]; info: { name: string; wert: string }[]; hinweise: string[] }
type Bau = { teile: { ziel: Koerper; q: Quelle; result: Awaited<ReturnType<typeof magnetBauen>> }[]; handles: Handle[] };
async function standFuer(k: Pick<Kontext, "zustand" | "kern" | "signal">, p: MagnetWerte): Promise<Stand> {
  const qs = quellenAus(p);
  const info: Stand["info"] = [], hinweise = [tr("Haftkraft auf Stahl ohne Spalt; durch Kunststoff deutlich weniger."), tr("Magnete vom Stapel nehmen, Oberseite markieren. A: Markierung zur Fuge; B: von der Fuge weg. In der Pause einkleben, bis zum Boden drücken und 10 s halten.")];
  const teile: Stand["teile"] = [];
  for (let q of qs) {
    const ziel = koerper(k, q);
    if (p.a === "ecken" && !q.innen) q = await ecken(k, q, p);
    const inf = await k.kern.anfrage("info", { handle: ziel.erzeuger?.art === "magnet" ? ziel.basisHandle ?? ziel.handle : ziel.handle }, { signal: k.signal });
    const boxEcken: Vec3[] = [];
    for (const x of [inf.min[0], inf.max[0]]) for (const y of [inf.min[1], inf.max[1]]) for (const z of [inf.min[2], inf.max[2]]) boxEcken.push([x, y, z]);
    const zFlaeche = punkt(q.punkt, q.normale) - Math.min(...boxEcken.map(p => punkt(p, q.normale)));
    let art: MagnetArt = q.innen ? p.tB : p.t;
    let spiel = q.innen ? p.spielB : p.spiel, luft = q.innen ? p.luftB : p.luft;
    const unten = q.innen && p.druckB === "wie" && richtungAnwenden(ziel.platzierung, q.normale)[2] < 0;
    const planBauen = () => magnetPlan({ flaecheUnten: unten, magnet: magnetAus(p), art, zFlaeche, spiel, luft, decke: p.decke });
    let plan: MagnetPlan;
    try { plan = planBauen(); } catch (e) {
      if (!q.innen || art !== "eingeschlossen" || !(e as { mindestdicke?: boolean })?.mindestdicke) throw e;
      art = "kleben"; spiel = SPIEL_START.kleben; luft = LUFT_START.kleben; plan = planBauen(); hinweise.push(tr("Gegenstück zu dünn für eingeschlossen: Art B springt auf kleben (Startwerte)"));
    }
    const druckOben = unten ? einheit(richtungAnwenden(invers(ziel.platzierung), [0, 0, 1])) : q.normale;
    teile.push({ q, ziel, plan, bau: { basis: ziel.erzeuger?.art === "magnet" ? ziel.basisHandle ?? ziel.handle : ziel.handle, orte: q.orte, normale: q.normale, plan, zFlaeche, sockel: p.sockel === "auto", wand: p.wand, innen: q.innen, paar: qs.length === 2 ? qs[0].id : undefined, druckOben } });
    info.push({ name: q.innen ? tr("Teil B") : tr("Teil A"), wert: tr`${q.orte.length}× Tasche Ø${mm(plan.d)} (Magnet ${mm(plan.magnet.d)} + Spiel ${mm(plan.spiel)}) × ${mm(plan.tiefe)} · Luft ${mm(plan.roheLichteHoehe)}${plan.art === "eingeschlossen" ? tr` · Decke ${mm(plan.abdeckung)}` : ""} · Mindestdicke ${mm(plan.mindestDicke)}` });
    if (plan.pause) info.push({ name: tr("Pause"), wert: `bei Z ${mm(plan.pause.z)} = Oberkante Tasche (${q.innen ? unten ? tr("Teil B wie jetzt") : tr("Teil B umgedreht") : tr("Teil A")}) – im Slicer setzen; ${q.innen ? unten ? tr("Markierung oben") : tr("Markierung unten") : tr("Markierung oben")}` });
    hinweise.push(...plan.warnungen);
    if (ziel.erzeuger && ziel.erzeuger.art !== "magnet") hinweise.push(tr("Vorherige Erzeugerparameter werden aufgelöst; fertige Quellgeometrie bleibt als Magnet-Basis erhalten"));
  }
  if (teile.length === 2) {
    // Ecken von A wurden eventuell neu eingerückt: B stets erneut genau auf diese Orte projizieren.
    const a = teile[0], b = teile[1], an = einheit(richtungAnwenden(a.ziel.platzierung, a.q.normale)), bn = einheit(richtungAnwenden(b.ziel.platzierung, b.q.normale)), bp = anwenden(b.ziel.platzierung, b.q.punkt);
    b.bau.orte = a.q.orte.map(p => { const ap = anwenden(a.ziel.platzierung, p); const d = punkt(minus(bp, ap), bn) / punkt(an, bn); if (d < -.001 || d > 5 || punkt(an, bn) > -Math.cos(2 * Math.PI / 180)) throw new Error(tr("Gegenstück nicht mehr parallel oder Spalt größer als 5 mm")); return anwenden(invers(b.ziel.platzierung), plus(ap, mal(an, d))); });
    b.q = { ...b.q, orte: b.bau.orte };
  }
  return { p, teile, info, hinweise: [...new Set(hinweise)] };
}

export async function magnetAusfuehrung(k: Kontext, opt: { bearbeite?: string; setzen?: Parameter } = {}): Promise<void> {
  const par = k.parameter as { bearbeite?: string } | undefined;
  const id = opt.bearbeite ?? par?.bearbeite ?? k.zustand().auswahl.objekte[0];
  const auswahl = id ? k.zustand().szene.objekte.get(id) : undefined;
  if (auswahl?.art === "koerper" && auswahl.erzeuger?.art === "magnet") { const s = sperre(auswahl); if (s) { k.ablehnen(s); return; } }
  let p = SCHEMA.parse(auswahl?.art === "koerper" && auswahl.erzeuger?.art === "magnet" ? auswahl.erzeuger.parameter : startParameter(MAGNET_DEF));
  const anfang = JSON.stringify(p);
  if (auswahl?.art === "koerper" && auswahl.erzeuger?.art === "magnet" && !quellenAus(p).some(q => q.id === auswahl.id)) { k.ablehnen(tr("Magnet-Erzeuger gehört zu anderen Quellkörpern – duplizierte Taschen mit neuem Befehl neu setzen")); return; }
  const warPaar = quellenAus(p).length === 2;
  if (opt.setzen) p = SCHEMA.parse(kopplungAnwenden(MAGNET_DEF, p, opt.setzen));
  if (warPaar && p.u === "keins") { k.ablehnen(tr("Bestehendes Magnetpaar gemeinsam bearbeiten: Gegenstück kann nicht einzeln abgetrennt werden")); return; }
  const cache = new KoerperCache(k);
  const startAuswahl = k.zustand().auswahl;
  const vorig = auswahl?.art === "koerper" && auswahl.erzeuger?.art === "magnet" && k.quelle === "nutzer" ? nachjustierbar(k.zustand(), "magnet", auswahl.id) : null;
  let qs = quellenAus(p), phase: "orte" | "gegen" | "fertig" = qs.length ? "fertig" : "orte";
  const eigene = new Set<Handle>();
  const bauen = async (st: Stand): Promise<Bau> => {
    const handles: Handle[] = [], teile: Bau["teile"] = [];
    try { for (const t of st.teile) { const result = await magnetBauen(k.kern, t.bau, { signal: k.signal, belegen: h => { handles.push(h); eigene.add(h); k.belegen(h); } }); teile.push({ q: t.q, ziel: t.ziel, result }); } return { teile, handles }; }
    catch (e) { void verdraengtFreigeben(k, handles); throw e; }
  };
  const weg = (b: Bau) => { void verdraengtFreigeben(k, b.handles); };
  const v = new Vorschau<Stand, Bau>(bauen, weg);
  let ende = false, timer: ReturnType<typeof setTimeout> | undefined;
  v.onAenderung = s => { if (ende || k.signal.aborted || !s.ergebnis || s.veraltet) return; vorschauListe.value = s.ergebnis.teile.map(t => ({ handle: t.result.handle, matrix: t.ziel.platzierung, stil: "vorschau" })); vorschauErsetztListe.value = s.ergebnis.teile.map(t => t.ziel.id); };
  k.amEnde(() => { ende = true; clearTimeout(timer); v.verwerfen(); vorschauListe.value = []; vorschauErsetztListe.value = []; });
  for (;;) {
    p = { ...p, quellen: JSON.stringify(qs) };
    let st: Stand | null = null, fehler = "";
    try { if (qs.length) st = await standFuer(k, p); } catch (e) { if (k.signal.aborted) throw e; fehler = e instanceof Error ? e.message : String(e); }
    clearTimeout(timer);
    if (st) { const neu = st; timer = setTimeout(() => { if (!ende) v.setze(neu); }, 300); }
    else { v.verwerfen(); vorschauListe.value = []; vorschauErsetztListe.value = []; }
    const f = fragenMitWerten(magnetFragen(p), p);
    const a = opt.setzen ? { art: "fertig" as const } : await k.frage({
      hinweis: phase === "orte" ? tr("Magnetorte auf einer ebenen Fläche klicken; Ecken wählt vier Orte, Rücktaste entfernt den letzten, Enter weiter") : phase === "gegen" ? tr("Gegenfläche anklicken – Spalt höchstens 5 mm, parallel ±2°") : tr("Magnettaschen – Optionen ändern, Enter übernimmt"),
      punkt: phase !== "fertig", felder: f.felder, gruppen: f.gruppen, ...(phase === "orte" && qs.length > 0 ? { wahl: [{ wert: "zurueck", name: tr("Letzten Ort entfernen"), taste: "Rücktaste" }], rueckgaengig: "zurueck" } : {}), fertigErlaubt: phase !== "gegen" && qs.length > 0,
      info: [...(st?.info ?? []), ...(fehler ? [{ name: tr("Fehler"), wert: fehler }] : []), ...(st?.hinweise ?? []).map(wert => ({ name: tr("Hinweis"), wert })), ...(v.zustand.fehler ? [{ name: tr("Vorschau"), wert: v.zustand.fehler.message }] : [])],
    });
    clearTimeout(timer);
    if (a.art === "punkt") {
      try {
        if (phase === "gegen") { const b = await gegenquelle(k, cache, a.punkt, st?.teile[0].q ?? qs[0]); qs = [st?.teile[0].q ?? qs[0], b]; phase = "fertig"; }
        else {
          const q = await quelle(k, cache, a.punkt, qs[0]?.id);
          if (qs.length && (punkt(q.normale, qs[0].normale) < .99999 || Math.abs(punkt(minus(q.punkt, qs[0].punkt), q.normale)) > .001)) throw new Error(tr("Alle Magnetorte müssen auf derselben Fläche liegen"));
          if (p.a === "ecken") qs = [q];
          else if (qs.length) { const alt = qs[0], j = alt.orte.findIndex(p => Math.hypot(...minus(p, q.punkt)) < .1); qs = [{ ...alt, orte: j >= 0 ? alt.orte.filter((_, i) => i !== j) : [...alt.orte, q.punkt] }]; if (!qs[0].orte.length) qs = []; }
          else qs = [q];
        }
      } catch (e) { if (k.signal.aborted) throw e; k.ablehnen(e instanceof Error ? e.message : String(e)); }
      continue;
    }
    if (a.art === "wahl" && a.wert === "zurueck") { qs = qs.length && qs[0].orte.length > 1 ? [{ ...qs[0], orte: qs[0].orte.slice(0, -1) }] : []; continue; }
    if (a.art !== "fertig") {
      const r = antwortAnwenden(MAGNET_DEF, f, p, a); if (!r.ok) { k.ablehnen(r.grund); continue; }
      if (warPaar && (r.p as MagnetWerte).u === "keins") { k.ablehnen(tr("Bestehendes Magnetpaar gemeinsam bearbeiten: Gegenstück kann nicht einzeln abgetrennt werden")); continue; }
      p = r.p as MagnetWerte;
      if (p.u === "keins") qs = qs.slice(0, 1);
      continue;
    }
    if (!qs.length) { k.ablehnen(tr("Mindestens einen Magnetort wählen")); if (opt.setzen) return; continue; }
    if (p.u === "magnet" && qs.length < 2) { phase = "gegen"; if (opt.setzen) { k.ablehnen(tr("Gegenkörper fehlt")); return; } continue; }
    if (!st) { k.ablehnen(fehler); if (opt.setzen) return; continue; }
    if (auswahl?.art === "koerper" && auswahl.erzeuger?.art === "magnet" && JSON.stringify(p) === anfang) return;
    let b: Bau;
    try { await v.untaetig(); b = v.passtZu(st) ? v.uebernehmen()! : await bauen(st); }
    catch (e) { if (k.signal.aborted) throw e; k.ablehnen(tr`Magnettaschen: ${e instanceof Error ? e.message : String(e)}`); if (opt.setzen) return; continue; }
    if (b.teile.some(t => k.zustand().szene.objekte.get(t.ziel.id) !== t.ziel)) { weg(b); k.ablehnen(tr("Zielkörper während der Berechnung geändert – neu starten")); return; }
    let szene = k.zustand().szene;
    const satzId = b.teile[0].ziel.erzeuger?.art === "magnet" ? b.teile[0].ziel.erzeuger.satz?.id ?? neueId("magnet-paar") : neueId("magnet-paar");
    const parameter = { ...p, tB: st.teile[1]?.plan.art ?? p.tB, quellen: JSON.stringify(b.teile.map(t => t.q)) };
    for (const [i, t] of b.teile.entries()) {
      const basis = t.ziel.erzeuger?.art === "magnet" ? t.ziel.basisHandle ?? t.ziel.handle : t.ziel.handle;
      const edit = t.ziel.erzeuger?.art === "magnet";
      const ersetzt = geometrieErsetzen(szene, t.ziel.id, { handle: t.result.handle, historien: edit ? [] : t.result.historien });
      szene = ersetzt.szene; st.hinweise.push(...ersetzt.hinweise);
      let fl = szene.objekte.get(t.ziel.id) as Koerper;
      const tags = new Set((await k.kern.anfrage("info", { handle: t.result.handle }, { signal: k.signal })).flaechen.map(f => f.tag));
      // Beim Neubau aus der Basis gibt es keine belastbare Historie von der vorherigen Taschentopologie.
      const massWeg = [...szene.objekte.values()].filter(m => m.art === "mass" && m.ziele.some(z => z.objekt === t.ziel.id && z.tag !== undefined && (edit || !tags.has(z.tag))));
      if (massWeg.length) { szene = ohneObjekte(szene, massWeg.map(m => m.id)); st.hinweise.push(tr`${massWeg.length} Maße auf nicht mehr eindeutig zuordenbaren Taschenflächen entfernt`); }
      const farben = edit ? [] : fl.flaechenFarben.filter(([tag]) => tags.has(tag));
      if (farben.length !== fl.flaechenFarben.length) st.hinweise.push(tr("Flächenfarben auf nicht mehr eindeutig zuordenbarer Topologie entfernt"));
      fl = { ...fl, flaechenFarben: farben };
      szene = mitObjekt(szene, { ...fl, basisHandle: basis, einlagen: [...(fl.einlagen ?? []).filter(e => !e.id.startsWith("magnet-")), ...t.result.einlagen], druckOben: st.teile[i].bau.druckOben, erzeuger: { art: "magnet", version: MAGNET_VERSION, parameter, satz: { id: satzId, rolle: i === 0 ? "a" : "b", partner: b.teile.filter(x => x !== t).map(x => x.ziel.id) } } });
    }
    const vorher = k.zustand(), neu = { szene, auswahl: { objekte: b.teile.map(t => t.ziel.id), teile: [] } };
    if (vorig && nachjustierbar(vorher, "magnet", id) === vorig) zustandUebernehmen(vorig.name, neu, false, { ersetzen: true });
    else k.uebernehmen(tr("Magnettaschen"), neu);
    erzeugerLaufMerken(k.quelle === "nutzer" ? { art: "magnet", befehl: MAGNET_BEFEHL, name: vorig?.name ?? tr("Magnettaschen"), zustand: k.zustand(), stand: standZaehler.peek(), vorher: vorig?.vorher ?? vorher, ids: b.teile.map(t => t.ziel.id), parameter, auswahl: startAuswahl } : null);
    vorgabenMerken(MAGNET_BEFEHL, { ...p, quellen: "[]" });
    void verdraengtFreigeben(k, b.teile.flatMap(t => t.result.zwischen));
    meldung.value = { text: tr`Magnettaschen erzeugt · ${st.info.map(i => `${i.name}: ${i.wert}`).join(" · ")} · ${st.hinweise.join(" · ")}`, art: "info" };
    return;
  }
}
export const MAGNET_DEF: ErzeugerDef<MagnetWerte, MagnetWerte> = {
  art: "magnet", version: MAGNET_VERSION, befehl: MAGNET_BEFEHL, name: tr("Magnettaschen"), schema: SCHEMA, vorgaben, migrieren: magnetMigrieren, kopplung: MAGNET_KOPPLUNG,
  plan: p => ({ ok: true, plan: p }), fragen: magnetFragen, ausfuehren: magnetAusfuehrung, mehrteilVorschau: true,
  // Die gekoppelte Zielgeometrie rechnet der spezialisierte Lauf des Rahmens aus ihrer gespeicherten Basis.
  bauen: async (kern, p, o) => {
    const st = await standFuer({ kern, signal: o.signal, zustand: () => zustand.peek() }, p);
    const teile = [];
    for (const t of st.teile) {
      const b = await magnetBauen(kern, t.bau, o);
      teile.push({ rolle: t.q.innen ? "b" : "a", name: t.ziel.name, handle: b.handle, anordnung: t.ziel.platzierung ?? EINS, druckOben: t.q.normale, druckbar: true });
    }
    return { teile, info: st.info, hinweise: st.hinweise };
  },
};
export const magnetAnmelden = (): Abmelden =>
  registriere({ id: "magnet", name: tr("Magnettaschen"), erzeuger: [MAGNET_DEF], befehle: [{ katalog: MAGNET_KATALOG, ausfuehrung: erzeugerAusfuehrung(MAGNET_DEF), skript: MAGNET_SKRIPT }] });

// ── Migration v1 → v2 ──────────────────────────────────────────────────────────────────────────────
// Aus den Einlagen des Objekts und seines Satz-Partners (Rolle a/b): spiel = dTasche − d, Luft = Tiefe − Magnethöhe
// (eingeschlossen zusätzlich − Toleranz = roheLichteHoehe), Decke = Abdeckung (mm). So rechnet ein Neubau dieselben
// Taschen; Drucker, Material, Schicht-Vorgabe und „Abdeckung in Schichten“ entfallen. Mindestwand ← minWand der Einlage.
interface AltTasche { spiel: number; luft: number; decke: number | null; wand: number | null }
function altTasche(o: Readonly<Record<string, unknown>> | undefined): AltTasche | null {
  const e = Array.isArray(o?.einlagen) ? (o.einlagen as unknown[]).find((x): x is Record<string, unknown> => typeof x === "object" && x !== null && String((x as { id?: unknown }).id).startsWith("magnet-")) : undefined;
  const p = e && typeof e.parameter === "object" && e.parameter !== null ? (e.parameter as Record<string, unknown>) : undefined;
  if (!e || !p || [p.dTasche, p.d, p.h, p.toleranz, e.unten, e.oben].some(x => typeof x !== "number")) return null;
  const n = (x: unknown) => x as number, r = (x: number) => Math.round(x * 1e9) / 1e9;
  const tiefe = n(e.oben) - n(e.unten), zu = e.eingeschlossen === true;
  return { spiel: r(n(p.dTasche) - n(p.d)), luft: r(tiefe - n(p.h) - (zu ? n(p.toleranz) : 0)), decke: zu ? r(-n(e.oben)) : null, wand: typeof p.minWand === "number" ? p.minWand : null };
}
export function magnetMigrieren(alt: Parameter, _von: number, k?: MigrationsKontext): Parameter {
  const { abdeckung: _a, drucker: _d, material: _m, profil: _p, ...rest } = alt;
  void _a; void _d; void _m; void _p;
  const artA = (MAGNET_ARTEN as readonly unknown[]).includes(alt.t) ? (alt.t as MagnetArt) : "eingeschlossen";
  const artB = (MAGNET_ARTEN as readonly unknown[]).includes(alt.tB) ? (alt.tB as MagnetArt) : "eingeschlossen";
  const satz = k?.objekt?.erzeuger as { satz?: { rolle?: unknown; partner?: unknown } } | undefined;
  const rolle = satz?.satz?.rolle === "b" ? "b" : "a";
  const partner = Array.isArray(satz?.satz?.partner) ? k?.objektVon?.(String(satz!.satz!.partner[0])) : undefined;
  const a = altTasche(rolle === "a" ? k?.objekt : partner), b = altTasche(rolle === "b" ? k?.objekt : partner);
  return {
    ...rest,
    spiel: a?.spiel ?? SPIEL_START[artA], luft: a?.luft ?? LUFT_START[artA],
    spielB: b?.spiel ?? SPIEL_START[artB], luftB: b?.luft ?? LUFT_START[artB],
    decke: a?.decke ?? b?.decke ?? DECKE_START, wand: a?.wand ?? b?.wand ?? WAND_START,
  };
}
