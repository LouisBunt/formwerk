// Armierung (Befehl „druck.armierung“): ein gemeinsamer Kanal für Stab, Rohr oder Gewindestange durch
// mehrere Teile – B-Rep-Körper und Netzkörper gemischt. Teile vorher wählen (oder im Befehl anklicken: ein Klick nimmt
// ein Teil hinzu oder heraus), Formwerk legt sofort eine Auto-Achse; Stab (d), Drucklage (p), Achse (a: Auto · 2 Punkte),
// Ø gemessen, Klebespalt, Mindestwand, Endwand in der Leiste, Fase (f), Luftrinne (l), Kegelende (k) rechts.
// Vorschau: halbtransparentes Kanalrohr, Achse, Querfugen grün, Längsfugen blau, rote Ringe bei Wand < w, je Teil ein
// grauer „oben“-Pfeil. Enter: Fehler blockieren (Durchbruch, geschlossen, Achse verlässt das Material), Warnungen nicht;
// genau EIN Verlaufsschritt „Armierung (n Teile)“ – Teile mit Kanal (flach), ein Platzhalter-Stab (Im Export: aus,
// Gruppe „Armierung n“, Erzeuger „armierungsstab“ mit allen Werten) und eine Meldung mit Zuschnitt, Epoxid und
// Montagefolge. Ändern im MVP: Strg+Z und neu aufrufen (startet mit den zuletzt benutzten Werten; ist der Platzhalter
// gewählt, mit dessen Werten).
//
// Planung rein in armierung-plan.ts (Netze der Teile: Körper tesselliert „export“, Netzkörper direkt), Abziehen und
// Prüfen in armierung-anwenden.ts. Vorbereitung (BVH, Fugen) einmal je Teilesatz, der Plan je Änderung neu.

import { type HilfsLinie, hilfslinien, hilfslinienFarbig, vorschauListe } from "../app/hilfen.ts";
import { type Anforderung, type Antwort, type Feld, type InfoZeile, type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { HALBZEUG_IDS, HALBZEUG_VORGABE, HALBZEUGE, istHalbzeugId } from "../daten/halbzeuge.ts";
import type { Handle, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { alsNetzObjekt } from "../netz/objekte.ts";
import { mitObjekt, neueId, type Szene, type SzObjekt } from "../szene/szene.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { kanalAbziehenKoerper, kanalAbziehenNetz } from "./armierung-anwenden.ts";
import {
  ARMIERUNG_START, ArmierungFehler, type ArmPlan, armierungPlanen, armierungVorbereiten, type ArmTeil, kanalMass, LAGE_NAMEN, LAGEN, type Lage, PROFIL_NAMEN, type Vorbereitung, zahl,
} from "./armierung-plan.ts";
import { EINS, einheit, kreuz, laenge, mal, minus, plus, punkt } from "./mathe.ts";
import { geometrieErsetzen } from "./merkmale.ts";
import { verdraengtFreigeben, werkzeugbauFuer } from "./werkzeugbau.ts";
import { tr } from "../sprache/sprache.ts";

export const ARMIERUNG_BEFEHL = "druck.armierung";
export const STAB_ERZEUGER = "armierungsstab";
const GRUPPE = tr("Armierung");

type Teil = Extract<SzObjekt, { art: "koerper" | "netz" }>;
interface Werte {
  stab: string;
  d: number; // Ø gemessen
  s: number; // Klebespalt radial
  lage: Lage;
  w: number;
  endwand: number;
  fase: boolean;
  rinne: boolean;
  kegel: boolean;
  achse: "auto" | "punkte";
  p1: Vec3 | null;
  p2: Vec3 | null;
}

function vorgabe(): Werte {
  const h = HALBZEUGE[HALBZEUG_VORGABE];
  return { stab: h.id, d: h.d, s: h.klebespalt, lage: "offen", w: ARMIERUNG_START.wand, endwand: ARMIERUNG_START.endwand, fase: true, rinne: true, kegel: true, achse: "auto", p1: null, p2: null };
}
// Gemerkte bzw. Platzhalter-Werte übernehmen, soweit gültig
function werteAus(basis: Werte, x: Record<string, unknown>): Werte {
  const w = { ...basis };
  const zahlIn = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
  if (typeof x.stab === "string" && (istHalbzeugId(x.stab) || x.stab === "eigen")) w.stab = x.stab;
  else if (typeof x.halbzeug === "string" && (istHalbzeugId(x.halbzeug) || x.halbzeug === "eigen")) w.stab = x.halbzeug;
  if (w.stab !== basis.stab && istHalbzeugId(w.stab)) (w.d = HALBZEUGE[w.stab].d), (w.s = HALBZEUGE[w.stab].klebespalt);
  w.d = zahlIn(x.d, 3, 20) ?? w.d;
  w.s = zahlIn(x.s, 0.05, 0.6) ?? w.s;
  if (typeof x.lage === "string" && (LAGEN as readonly string[]).includes(x.lage)) w.lage = x.lage as Lage;
  w.w = zahlIn(x.w, ARMIERUNG_START.wandMin, 15) ?? w.w;
  w.endwand = zahlIn(x.endwand, 0, 50) ?? w.endwand;
  for (const k of ["fase", "rinne", "kegel"] as const) if (typeof x[k] === "boolean") w[k] = x[k] as boolean;
  return w;
}

const istTeil = (o: SzObjekt | undefined): o is Teil => o?.art === "koerper" || o?.art === "netz";
const istStab = (o: SzObjekt | undefined) => o?.art === "koerper" && o.erzeuger?.art === STAB_ERZEUGER;

async function armierung(k: Kontext) {
  const z0 = k.zustand();
  let werte = vorgabe();
  if (k.quelle === "nutzer" || k.vorgaben === "zuletzt") werte = werteAus(werte, vorgabenLesen(ARMIERUNG_BEFEHL));
  // Ist der Platzhalter einer früheren Armierung gewählt, startet der Befehl mit dessen Werten
  const stab = z0.auswahl.objekte.map((id) => z0.szene.objekte.get(id)).find(istStab);
  if (stab?.art === "koerper" && stab.erzeuger) werte = werteAus(werte, stab.erzeuger.parameter);
  let ids = z0.auswahl.objekte.filter((id) => istTeil(z0.szene.objekte.get(id)) && !istStab(z0.szene.objekte.get(id)));
  // Gesperrte Teile der Startauswahl nicht bearbeiten – mit Hinweis an der ersten Frage
  const gesperrt = ids.map((id) => z0.szene.objekte.get(id) as Teil).filter((o) => o.gesperrt);
  const gesperrtHinweis = gesperrt.length ? tr`Gesperrt, nicht dabei: ${gesperrt.map((o) => `„${o.name}“`).join(", ")}` : null;
  ids = ids.filter((id) => !gesperrt.some((o) => o.id === id));

  const wb = werkzeugbauFuer(k);
  let vorb: { schluessel: string; v: Vorbereitung } | null = null;
  let plan: ArmPlan | null = null, planFehler: string | null = null;
  let rohr: { schluessel: string; handle: Handle } | null = null;
  k.amEnde(() => {
    hilfslinien.value = [];
    hilfslinienFarbig.value = [];
    vorschauListe.value = [];
  });

  for (;;) {
    await rechnen();
    await zeigen();
    const a: Antwort = await k.frage(frage());
    switch (a.art) {
      case "punkt": {
        if (werte.achse === "punkte") {
          if (!werte.p1 || werte.p2) werte = { ...werte, p1: [...a.punkt.p], p2: null };
          else werte = { ...werte, p2: [...a.punkt.p] };
          continue;
        }
        const o = a.punkt.objekt ? k.zustand().szene.objekte.get(a.punkt.objekt) : undefined;
        if (!istTeil(o) || istStab(o)) {
          k.ablehnen(tr("Daneben – ein Körper oder Netzkörper nimmt ein Teil hinzu oder heraus"));
          continue;
        }
        if (o.gesperrt) {
          k.ablehnen(tr`„${o.name}“ ist gesperrt`);
          continue;
        }
        ids = ids.includes(o.id) ? ids.filter((x) => x !== o.id) : [...ids, o.id];
        continue;
      }
      case "wahl":
        if (!wahlAnwenden(a.gruppe ?? "", a.wert)) k.ablehnen(tr`„${a.gruppe ?? ""}=${a.wert}“ gibt es hier nicht`);
        continue;
      case "werte": {
        const [d, s, w, e] = a.werte;
        const neu = { ...werte };
        const pruef: [keyof Werte, number | undefined, number, number, string][] = [["d", d, 3, 20, "Ø"], ["s", s, 0.05, 0.6, tr("Klebespalt")], ["w", w, ARMIERUNG_START.wandMin, 15, tr("Mindestwand")], ["endwand", e, 0, 50, tr("Endwand")]];
        let grund: string | null = null;
        for (const [feld, x, lo, hi, name] of pruef) {
          if (x === undefined || Number.isNaN(x)) continue;
          if (!(Number.isFinite(x) && x >= lo && x <= hi)) grund ??= tr`${name} ${zahl(x)} mm geht nicht (${zahl(lo)} … ${zahl(hi)})`;
          else (neu as Record<string, unknown>)[feld] = x;
        }
        if (grund) k.ablehnen(grund);
        else werte = neu;
        continue;
      }
      case "fertig":
        if (await fertig()) return;
        continue;
      default:
        k.ablehnen(tr("Diese Eingabe passt hier nicht"));
    }
  }

  // ── Planen ──
  async function rechnen() {
    plan = null;
    planFehler = null;
    const s = k.zustand().szene;
    ids = ids.filter((id) => istTeil(s.objekte.get(id)));
    if (!ids.length) return;
    if (werte.achse === "punkte" && !(werte.p1 && werte.p2)) return;
    const schluessel = ids.map((id) => {
      const o = s.objekte.get(id) as Teil;
      return `${id}:${o.art === "koerper" ? o.handle : netzKennung(o)}:${o.platzierung.join(",")}`;
    }).join("|");
    try {
      if (vorb?.schluessel !== schluessel) {
        const teile: ArmTeil[] = [];
        for (const id of ids) {
          const o = s.objekte.get(id) as Teil;
          const netz = o.art === "koerper" ? await k.kern.anfrage("tessellieren", { handle: o.handle, qualitaet: "export" }, { signal: k.signal }) : o.netz;
          teile.push({ id, name: o.name, netz, matrix: o.platzierung });
        }
        vorb = { schluessel, v: armierungVorbereiten(teile, { signal: k.signal }) };
      }
      plan = armierungPlanen(vorb.v, {
        halbzeug: werte.stab, d: werte.d, s: werte.s, lage: werte.lage, w: werte.w, endwand: werte.endwand, fase: werte.fase, rinne: werte.rinne, kegelende: werte.kegel,
        ...(werte.achse === "punkte" && werte.p1 && werte.p2 && { achse: { von: werte.p1, bis: werte.p2 } }), signal: k.signal,
      });
    } catch (e) {
      if (k.signal.aborted) throw e;
      planFehler = e instanceof Error ? e.message : String(e);
    }
  }

  // ── Vorschau ──
  async function zeigen() {
    const p = plan;
    if (!p || p.kanal[1] <= p.kanal[0]) {
      hilfslinien.value = werte.p1 && !werte.p2 ? kreuzLinien(werte.p1, 3) : [];
      hilfslinienFarbig.value = [];
      await rohrSetzen(null);
      return;
    }
    const a = p.achse.richtung, r = p.mass.r;
    const P = (t: number): Vec3 => plus(p.achse.start, mal(a, t));
    const ueber = 5;
    hilfslinien.value = [[P(p.material[0] - ueber), P(p.material[1] + ueber)]];
    const linien: HilfsLinie[] = [];
    for (const q of p.querfugen) linien.push({ punkte: ring(P(q.t), a, r + 1.5), farbe: "fuge" });
    for (const f of p.laengsfugen) linien.push({ punkte: [P(f.t0), P(f.t1)].map((x) => plus(x, mal(einheit(kreuz(a, f.normale)), r + 1.5))), farbe: "laengsfuge" });
    const rote = p.roteRinge.length > 24 ? p.roteRinge.filter((_, i) => i % Math.ceil(p.roteRinge.length / 24) === 0) : p.roteRinge;
    for (const t of rote) linien.push({ punkte: ring(P(t), a, r + 0.8), farbe: "fehler" });
    for (const t of p.teile) {
      const m = P((Math.max(t.tIn, p.kanal[0]) + Math.min(t.tOut, p.kanal[1])) / 2);
      linien.push(...pfeil(m, t.oben, r + 8).map((punkte) => ({ punkte, farbe: "hinweis" as const })));
    }
    hilfslinienFarbig.value = linien;
    await rohrSetzen(p);
  }
  async function rohrSetzen(p: ArmPlan | null) {
    const schluessel = p ? `${p.kanalVon.join(",")}|${p.kanalBis.join(",")}|${p.mass.r}` : "";
    if (rohr?.schluessel === schluessel) return;
    const alt = rohr;
    rohr = null;
    vorschauListe.value = [];
    if (alt) void verdraengtFreigeben(k, [alt.handle]);
    if (!p) return;
    const achse = minus(p.kanalBis, p.kanalVon);
    try {
      const h = (await k.kern.anfrage("primitiv", { def: { art: "zylinder", basis: p.kanalVon, achse: einheit(achse), radius: p.mass.r, hoehe: laenge(achse) } }, { signal: k.signal })).koerper;
      k.belegen(h);
      rohr = { schluessel, handle: h };
      vorschauListe.value = [{ handle: h, stil: "werkzeug" }];
    } catch (e) {
      if (k.signal.aborted) throw e;
    }
  }

  // ── Fragen ──
  function frage(): Omit<Anforderung, "beantworten"> {
    const p = plan;
    const felder: Feld[] = [
      { id: "d", name: "Ø (gemessen)", einheit: "mm", wert: werte.d, min: 3, max: 20, schritt: 0.05, startwert: istHalbzeugId(werte.stab) ? HALBZEUGE[werte.stab].d : 8 },
      { id: "s", name: tr("Klebespalt"), einheit: "mm", wert: werte.s, min: 0.05, max: 0.6, schritt: 0.05, startwert: istHalbzeugId(werte.stab) ? HALBZEUGE[werte.stab].klebespalt : 0.2 },
      { id: "w", name: tr("Mindestwand"), einheit: "mm", wert: werte.w, min: ARMIERUNG_START.wandMin, max: 15, schritt: 0.1, startwert: ARMIERUNG_START.wand },
      { id: "endwand", name: tr("Endwand"), einheit: "mm", wert: werte.endwand, min: 0, max: 50, schritt: 0.5, startwert: ARMIERUNG_START.endwand },
    ];
    const opt = (_gruppe: string, wert: string, name: string, an: boolean, hinweis?: string) => ({ wert, name, ...(an && { an: true }), ...(hinweis && { hinweis }) });
    const gruppen: WahlGruppe[] = [
      { id: "achse", name: tr("Achse"), taste: "a", optionen: [opt("achse", "auto", tr("Auto"), werte.achse === "auto", tr("Hauptachse + Pole der Querschnitte")), opt("achse", "punkte", "2 Punkte", werte.achse === "punkte", tr("Kanal genau von P1 bis P2"))] },
      { id: "stab", name: tr("Stab"), taste: "d", kompakt: true, optionen: [...HALBZEUG_IDS.map((id) => opt("stab", id, HALBZEUGE[id].name, werte.stab === id, HALBZEUGE[id].hinweis)), opt("stab", "eigen", tr("Eigener"), werte.stab === "eigen", tr("Ø im Feld „Ø (gemessen)“"))] },
      { id: "lage", name: tr("Drucklage"), taste: "p", optionen: LAGEN.map((l) => opt("lage", l, LAGE_NAMEN[l], werte.lage === l, l === "offen" ? tr("Achteck – in jeder Lage druckbar") : l === "liegend" ? tr("Tropfen, Spitze nach oben") : l === "stehend" ? tr("rund, Kegel an Decken") : tr("Szenen-Z ist oben"))) },
      { id: "fase", name: tr("Fase"), taste: "f", ort: "seite", abschnitt: tr("Kanal"), optionen: [opt("fase", "an", "an", werte.fase), opt("fase", "aus", "aus", !werte.fase)] },
      { id: "rinne", name: tr("Luftrinne"), taste: "l", ort: "seite", abschnitt: tr("Kanal"), optionen: [opt("rinne", "an", "an", werte.rinne), opt("rinne", "aus", "aus", !werte.rinne)] },
      { id: "kegel", name: tr("Kegelende"), taste: "k", ort: "seite", abschnitt: tr("Kanal"), optionen: [opt("kegel", "auto", "auto", werte.kegel), opt("kegel", "aus", "aus", !werte.kegel)] },
    ];
    let hinweis: string;
    if (!ids.length) hinweis = tr("Teile wählen – Achse wird automatisch gelegt – Enter übernimmt");
    else if (werte.achse === "punkte" && !werte.p1) hinweis = tr("Achse: ersten Punkt anklicken (Fang Mitte/Zentrum)");
    else if (werte.achse === "punkte" && !werte.p2) hinweis = tr("Achse: zweiten Punkt anklicken");
    else if (p) hinweis = tr`Kanal Ø ${zahl(p.mass.D, 2)} · ${p.teile.length} ${p.teile.length === 1 ? tr("Teil") : tr("Teile")} · ${p.querfugen.length + p.laengsfugen.length} ${p.querfugen.length + p.laengsfugen.length === 1 ? tr("Fuge") : tr("Fugen")}${p.ok ? tr(" – Enter übernimmt") : tr(" – Fehler, siehe Info")}`;
    else hinweis = planFehler ? tr`Armierung geht so nicht: ${planFehler}` : tr("Teile wählen");
    return { hinweis, punkt: true, felder, fertigErlaubt: !!p, gruppen, info: infoZeilen(), ...(werte.achse === "punkte" && { fang: ["Zentrum", "Mitte", "Ecke", "Fläche"] }) }; // sprache: fest
  }

  function infoZeilen(): InfoZeile[] {
    const p = plan;
    const z: InfoZeile[] = gesperrtHinweis ? [{ name: tr("Hinweis"), wert: gesperrtHinweis }] : [];
    if (!p) {
      const m = kanalMass(werte.d, werte.s, werte.lage);
      z.push({ name: "Kanal-Ø", wert: `${m.herleitung} (d + z + 2s) · Startwerte, nicht eingemessen` });
      if (planFehler) z.push({ name: tr("Fehler"), wert: planFehler });
      z.push({ name: tr("Teile"), wert: tr`${ids.length} gewählt` });
      return z;
    }
    const n = (x: number) => zahl(x, 0);
    for (const f of p.fehler) z.push({ name: tr("Fehler"), wert: f.text });
    z.push({ name: "Kanal-Ø", wert: tr`${p.mass.herleitung} · ${PROFIL_NAMEN[p.mass.profil]} (${LAGE_NAMEN[p.lage]}) · Startwerte` });
    z.push({ name: tr("Kanal"), wert: tr`${n(Math.min(p.kanal[1], p.material[1]) - Math.max(p.kanal[0], p.material[0]))} mm · Achse ${p.achse.auto ? "auto" : "2 Punkte"}` });
    z.push({ name: tr("Stab"), wert: `${p.halbzeug.name} ${n(p.stab.laenge)} mm → ${p.stab.hinweis.replace(/^.*→ /, "")}` });
    const quer = p.querfugen.length, laengs = p.laengsfugen.length;
    z.push({ name: tr("Teile"), wert: tr`${p.teile.length} · Fugen ${quer} quer, ${laengs} längs` });
    z.push({ name: tr("Mindestwand"), wert: Number.isFinite(p.wand.min) ? tr`${zahl(p.wand.min)} mm${p.wand.t !== null ? ` bei t = ${n(p.wand.t)}` : ""} (Ziel ${zahl(p.w)})` : "–" });
    z.push({ name: tr("Größter Stab"), wert: tr`Ø ${zahl(p.groessterStab.d, 1)} auf ganzer Länge` });
    const tab = [...p.laengenTabelle].filter((x) => x.laenge > 0).sort((x, y) => x.D - y.D).slice(0, 6);
    if (tab.length) z.push({ name: tr("Reicht"), wert: tab.map((x) => `${x.name.replace(/-Stab|Gewindestange /, "")} ${n(x.laenge)}`).join(" · ") });
    z.push({ name: tr("Masse · EI"), wert: `${zahl(p.stab.masse, 0)} g · ${zahl(p.stab.EI, 1)} N·m²` });
    z.push({ name: tr("Epoxid"), wert: `≈ ${zahl(p.epoxidMl, 1)} ml (+30 %)` });
    z.push({ name: tr("Drucklage"), wert: p.teile.map((t) => `${t.name}: ${PROFIL_NAMEN[t.profil]}`).join(" · ") });
    for (const w of p.warnungen) z.push({ name: tr("Warnung"), wert: w.text });
    for (const h of p.hinweise) z.push({ name: tr("Hinweis"), wert: h });
    return z;
  }

  function wahlAnwenden(gruppe: string, wert: string): boolean {
    switch (gruppe) {
      case "achse":
        if (wert !== "auto" && wert !== "punkte") return false;
        werte = { ...werte, achse: wert, ...(wert === "punkte" && plan && !werte.p1 && { p1: plan.kanalVon, p2: plan.kanalBis }) };
        return true;
      case "stab":
        if (wert === "eigen") werte = { ...werte, stab: "eigen" };
        else if (istHalbzeugId(wert)) werte = { ...werte, stab: wert, d: HALBZEUGE[wert].d, s: HALBZEUGE[wert].klebespalt };
        else return false;
        return true;
      case "lage":
        if (!(LAGEN as readonly string[]).includes(wert)) return false;
        werte = { ...werte, lage: wert as Lage };
        return true;
      case "fase":
      case "rinne":
        if (wert !== "an" && wert !== "aus") return false;
        werte = { ...werte, [gruppe]: wert === "an" };
        return true;
      case "kegel":
        if (wert !== "auto" && wert !== "aus") return false;
        werte = { ...werte, kegel: wert === "auto" };
        return true;
    }
    return false;
  }

  // ── Übernehmen (ein Schritt) ──
  async function fertig(): Promise<boolean> {
    const p = plan;
    if (!p) return (k.ablehnen(planFehler ?? (ids.length ? tr("Erst die Achse festlegen") : tr("Erst Teile wählen"))), false);
    if (!p.ok) return (k.ablehnen(p.fehler[0].text), false);
    const z = k.zustand();
    let szene: Szene = z.szene;
    const hinweise: string[] = [];
    const s = wb.sitzung();
    try {
      for (const [i, t] of p.teile.entries()) {
        meldung.value = { text: tr`Armierung: Teil ${i + 1}/${p.teile.length} – „${t.name}“`, art: "info" };
        const o = szene.objekte.get(t.id);
        if (!istTeil(o)) throw new ArmierungFehler(tr`„${t.name}“ ist nicht mehr da`);
        if (o.gesperrt) throw new ArmierungFehler(tr`„${o.name}“ ist gesperrt`);
        if (o.art === "koerper") {
          const r = await kanalAbziehenKoerper(k.kern, { handle: o.handle, platzierung: o.platzierung, name: o.name }, p, t, { bauen: (w) => s.werkzeug(w), belegen: (h) => k.belegen(h), signal: k.signal });
          const e = geometrieErsetzen(szene, o.id, { handle: r.handle, historien: [r.historie] });
          szene = e.szene;
          hinweise.push(...e.hinweise);
        } else {
          const r = await kanalAbziehenNetz({ netz: o.netz, platzierung: o.platzierung, name: o.name }, p, t, { signal: k.signal });
          szene = mitObjekt(szene, alsNetzObjekt(o, r.netz));
        }
      }
      // Platzhalter-Stab: Zylinder Ø d × L_stab, nie druckbar, in der Gruppe „Armierung n“
      const a = p.achse.richtung;
      const h = (await k.kern.anfrage("primitiv", { def: { art: "zylinder", basis: p.stab.start, achse: a, radius: p.mass.d / 2, hoehe: p.stab.laenge } }, { signal: k.signal })).koerper;
      k.belegen(h);
      const nr = naechsteNummer(szene);
      const gruppe = { id: neueId("g"), name: `${GRUPPE} ${nr}`, offen: false };
      szene = { ...szene, gruppen: [...szene.gruppen, gruppe] };
      const stabObjekt: SzObjekt = {
        id: neueId(), name: tr`Stab ${p.halbzeug.name.replace(/-Stab/, "")} × ${zahl(p.stab.laenge, 0)} mm`, art: "koerper", handle: h, platzierung: [...EINS] as Matrix4,
        sichtbar: true, gesperrt: false, druckbar: false, flaechenFarben: [], gruppe: gruppe.id,
        erzeuger: {
          art: STAB_ERZEUGER, version: 1,
          parameter: { halbzeug: werte.stab, d: p.mass.d, D: p.mass.D, s: p.mass.s, lage: p.lage, w: p.w, endwand: p.endwand, k: p.k, fase: werte.fase, rinne: werte.rinne, kegel: werte.kegel, start: p.stab.start, richtung: a, laenge: p.stab.laenge },
        },
      };
      szene = mitObjekt(szene, stabObjekt);
      k.uebernehmen(tr`Armierung (${p.teile.length} ${p.teile.length === 1 ? tr("Teil") : tr("Teile")})`, { szene, auswahl: { objekte: p.teile.map((t) => t.id), teile: [] } }); // ohne den Platzhalter: Strg+E nimmt sonst den Stab mit
    } catch (e) {
      if (k.signal.aborted) throw e;
      const text = e instanceof Error ? e.message : String(e);
      meldung.value = { text: tr`Armierung: ${text} – nichts geändert`, art: "fehler" };
      k.ablehnen(text);
      return false;
    } finally {
      s.abgeben();
    }
    if (k.quelle === "nutzer") vorgabenMerken(ARMIERUNG_BEFEHL, { stab: werte.stab, d: werte.d, s: werte.s, lage: werte.lage, w: werte.w, endwand: werte.endwand, fase: werte.fase, rinne: werte.rinne, kegel: werte.kegel });
    const warn = p.warnungen.map((w) => w.text);
    meldung.value = { text: [...p.montage, ...warn.map((w) => tr`Warnung: ${w}`), ...hinweise].join(" · "), art: warn.length ? "warnung" : "info" };
    return true;
  }
}

// Kennung eines Netzes ohne Hash: Länge und ein paar Stichproben (gleiche Arrays → gleicher Schlüssel)
const netzKennungen = new WeakMap<object, number>();
let netzZaehler = 0;
function netzKennung(o: Extract<SzObjekt, { art: "netz" }>): number {
  let n = netzKennungen.get(o.netz.positionen);
  if (n === undefined) netzKennungen.set(o.netz.positionen, (n = ++netzZaehler));
  return n;
}

// Ring (24-Eck) um p quer zu a
function ring(p: Vec3, a: Vec3, r: number): Vec3[] {
  const h: Vec3 = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = einheit(kreuz(h, a)), v = kreuz(a, u);
  return Array.from({ length: 25 }, (_, i) => plus(p, plus(mal(u, r * Math.cos((i * Math.PI) / 12)), mal(v, r * Math.sin((i * Math.PI) / 12)))));
}
// „oben“-Pfeil: Schaft und zwei Spitzenstriche
function pfeil(p: Vec3, oben: Vec3, l: number): Vec3[][] {
  const o = einheit(oben), spitze = plus(p, mal(o, l));
  const h: Vec3 = Math.abs(o[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const q = einheit(minus(h, mal(o, punkt(h, o))));
  return [[p, spitze], [spitze, plus(minus(spitze, mal(o, 2.5)), mal(q, 1.5))], [spitze, minus(minus(spitze, mal(o, 2.5)), mal(q, 1.5))]];
}
const kreuzLinien = (p: Vec3, r: number): Vec3[][] => [[minus(p, [r, 0, 0]), plus(p, [r, 0, 0])], [minus(p, [0, r, 0]), plus(p, [0, r, 0])], [minus(p, [0, 0, r]), plus(p, [0, 0, r])]];

function naechsteNummer(s: Szene): number {
  let n = 0;
  for (const g of s.gruppen) {
    const m = new RegExp(`^${GRUPPE} (\\d+)$`).exec(g.name);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return n + 1;
}

let angemeldet = false;
export function armierungAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(ARMIERUNG_BEFEHL, armierung);
}
