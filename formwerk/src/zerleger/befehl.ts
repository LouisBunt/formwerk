// STL-Zerleger (0.95, Befehl „druck.zerleger“): einen Netzkörper (oder Körper, tesselliert) in Teile schneiden, die
// ins Bett passen – Dübelkanäle an den Schnittflächen, Teile in Drucklage. Netz vorher wählen oder im Befehl anklicken.
// Leiste: Bettmaß X/Y/Z (Startwerte, Formwerk ist druckerfrei), Schnittart (s: Auto-Raster · von Hand), Kanäle (k:
// Dübel · keine), Dübel (d), Ablage (l: Drucklage · zusammen), 1.1: Mittelebene (m: aus · auto · X/Y/Z), Fugen (v:
// versetzt · durchgehend, nur mit Mittelebene), Stab (a: aus · auto · Katalog). Rechts: Rand, Schnittlagen von Hand je
// Achse, Dübel-Ø, Anzahl je Fläche, Lochtiefe, Ø-Stufen (auto · fest).
// Vorschau: Schnittebenen, Schnittkonturen und Dübelkreise als Hilfslinien. Enter: Fehler blockieren (Zelle zu groß,
// Durchbruch, Bilanz), Warnungen nicht; genau EIN Verlaufsschritt „<Name> zerlegen (n Teile)“ – das Original weicht n
// eigenen Netzkörpern „<Name> 1 … n“ in der Gruppe „<Name> zerlegt“; die Meldung nennt Dübel und Stiftlängen.
// Stabkanäle einer Armierung (Platzhalter „armierungsstab“ in der Szene) sind Sperrzonen für die Dübel.
// 1.2 Offene Flächen (Rüstungsteile aus Spielmodellen, dünne Schalen): erkennt der Befehl selbst und teilt sie über
// schale.ts – Dreiecke an den Ebenen zugeschnitten, Zellen um 2 × Wand + 1 mm kleiner (Feld „Wand“), damit die Stücke
// nach „Druckfertig“ (ganze Gruppe) noch ins Bett passen; ohne Dübel, Mittelebene und Stab.
//
// Planung rein in plan.ts (Vorbereitung einmal je Netz), Schneiden/Kanäle/Bilanz im Netz-Worker (ausfuehren.ts über
// netz/logik.ts „zerlegen“). Offene Fläche: Vorbereitung und Zuschnitt ebenfalls im Netz-Worker („schaleVorbereiten“,
// „schaleZuschnitt“, mit Fortschritt in der Meldungszeile), nur der Plan (schalePlanen, schnell) hier.
//
// Fast dichte Netze (Körper mit Löchern unter 5 % der Fläche, schale.ts fastDicht): der Befehl teilt sie nicht still
// als Fläche, er fragt (Gruppe „loecher“): „flaeche“ = trotzdem als Fläche teilen (wird innen hohl, „Druckfertig“
// verdickt die Haut) oder „abbrechen“ = nichts ändern. Ob „Netz reparieren“ die Löcher schließt, probiert er an einer
// Kopie aus – nur dann rät er dazu (sonst lief der Rat nach dem Reparieren im Kreis, Probe 2). Startwert „fragen“:
// Enter wird abgelehnt, bis gewählt ist. Fern: „loecher=flaeche“ bzw. „loecher=abbrechen“ gleich mit in die
// Antworten (wird auf jedem Weg angenommen und wirkt nur bei fast dichten Netzen); ohne Wahl lehnt „fertig“ mit der
// Meldung ab (antwort_passt_nicht), nichts ändert sich. Die Wahl gilt nur für das gewählte Teil: Wird ein anderes
// angeklickt, steht sie wieder auf „fragen“.
// Fern-Antworten gelten auf beiden Wegen: Werte des jeweils anderen Wegs (Kanäle, Dübel, Mittelebene, Fugen, Stab,
// Ø-Stufen, Dübelfelder auf dem Schalenweg; „wand“ auf dem Körperweg) nimmt der Befehl still an – sie stehen als
// gesperrte Gruppen bzw. Felder unter „Mehr“ – und merkt sie in seinen Werten; wirken tun sie nur auf ihrem Weg.
// So muss ein Skript nicht vorher wissen, welchen Weg der Befehl nimmt.

import { hilfslinien, hilfslinienFarbig } from "../app/hilfen.ts";
import { type Anforderung, type Antwort, type Feld, type InfoZeile, type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { HALBZEUGE, HALBZEUG_IDS, istHalbzeugId } from "../daten/halbzeuge.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { netzDienst } from "../netz/dienst.ts";
import { NetzFehler } from "../netz/typen.ts";
import { netzObjekt, type NetzObjekt } from "../netz/objekte.ts";
import type { NetzDaten } from "../netz/typen.ts";
import { mitObjekt, neueId, ohneObjekte, type Szene, type SzObjekt } from "../szene/szene.ts";
import { zahl } from "../werkzeuge/armierung-plan.ts";
import { anwenden } from "../werkzeuge/mathe.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { schalenHinweis, teileAblegen } from "./ausfuehren.ts";
import { type MittelebeneWahl, type Schnittart, type Schnitte, type Sperrzone, stifteText, ZERLEGER_START, type ZerlegerEinstellungen, type ZerlegerPlan, zerlegerPlanen, type ZerlegerVorbereitung, zerlegerVorbereiten } from "./plan.ts";
import { fastDicht, fastDichtText, SCHALE_OHNE_DUEBEL, SCHALE_START, type SchaleErgebnis, type SchalePlan, schalePlanen, type SchaleVorbereitung } from "./schale.ts";
import { STAB_IDS, stabOrt } from "./stab.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const ZERLEGER_BEFEHL = "druck.zerleger";
export const ARMIERUNGSSTAB = "armierungsstab"; // Erzeuger-Art des Platzhalter-Stabs der Armierung

type Teil = Extract<SzObjekt, { art: "koerper" | "netz" }>;
export type Ablage = "drucklage" | "zusammen";
interface Werte {
  bett: Vec3;
  rand: number;
  schnittart: Schnittart;
  schnitte: Schnitte; // von Hand (Weltlagen)
  kanaele: "duebel" | "keine";
  halbzeug: string;
  d: number;
  anzahl: number;
  tiefe: number; // 0 = auto
  ablage: Ablage;
  mittelebene: Mittelwahl; // 1.1
  versetzt: boolean;
  stab: string; // „aus“, „auto“ oder Halbzeug-Id
  stufen: boolean;
  wand: number; // 1.2: nur offene Flächen – Wand, die „Druckfertig“ danach um die Stücke legt
  loecher: Loecher; // fast dichte Netze: erst fragen, trotzdem als Fläche teilen oder abbrechen (nie gemerkt)
}
export type Loecher = "fragen" | "flaeche" | "abbrechen";
const LOECHER: readonly Loecher[] = ["fragen", "flaeche", "abbrechen"];
type LoecherWahl = { sv: SchaleVorbereitung; reparierenHilft: boolean }; // fast dichtes Netz, Wahl noch offen
type SchaleStand = { plan: SchalePlan; erg: SchaleErgebnis }; // 1.2: Plan und Zuschnitt einer offenen Fläche
export type Mittelwahl = "aus" | "auto" | "x" | "y" | "z";
const MITTEL: readonly Mittelwahl[] = ["aus", "auto", "x", "y", "z"];
/** Wahl der Leiste → Plan-Einstellung (Achse als Zahl). */
export const mittelebeneAus = (m: Mittelwahl): MittelebeneWahl => (m === "x" ? 0 : m === "y" ? 1 : m === "z" ? 2 : m);

// Dübel: Stäbe aus dem Halbzeug-Katalog (keine Rohre, keine Gewindestangen)
export const DUEBEL_IDS: readonly string[] = HALBZEUG_IDS.filter((id) => HALBZEUGE[id].art === "stab");
const BETT_MIN = 20, BETT_MAX = 2000;

function vorgabe(): Werte {
  const h = HALBZEUGE[ZERLEGER_START.halbzeug];
  return {
    bett: [...ZERLEGER_START.bett] as Vec3, rand: ZERLEGER_START.rand, schnittart: "auto", schnitte: [[], [], []], kanaele: "duebel", halbzeug: h.id, d: h.d, anzahl: ZERLEGER_START.anzahl, tiefe: 0, ablage: "drucklage",
    mittelebene: "aus", versetzt: true, stab: "aus", stufen: true, wand: SCHALE_START.wand, loecher: "fragen",
  };
}
// Gemerkte Werte übernehmen, soweit gültig (Schnitte von Hand gelten nur für ein Netz – nie gemerkt)
function werteAus(basis: Werte, x: Record<string, unknown>): Werte {
  const w = { ...basis, bett: [...basis.bett] as Vec3 };
  const zahlIn = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
  (["bettX", "bettY", "bettZ"] as const).forEach((k, a) => (w.bett[a] = zahlIn(x[k], BETT_MIN, BETT_MAX) ?? w.bett[a]));
  w.rand = zahlIn(x.rand, 0, 50) ?? w.rand;
  if (x.kanaele === "duebel" || x.kanaele === "keine") w.kanaele = x.kanaele;
  if (typeof x.halbzeug === "string" && DUEBEL_IDS.includes(x.halbzeug)) (w.halbzeug = x.halbzeug), (w.d = HALBZEUGE[x.halbzeug].d);
  w.d = zahlIn(x.d, 2, 30) ?? w.d;
  w.anzahl = zahlIn(x.anzahl, 1, 4) ?? w.anzahl;
  w.tiefe = zahlIn(x.tiefe, 0, 200) ?? w.tiefe;
  if (x.ablage === "drucklage" || x.ablage === "zusammen") w.ablage = x.ablage;
  if (typeof x.mittelebene === "string" && (MITTEL as readonly string[]).includes(x.mittelebene)) w.mittelebene = x.mittelebene as Mittelwahl;
  if (typeof x.versetzt === "boolean") w.versetzt = x.versetzt;
  if (typeof x.stab === "string" && (x.stab === "aus" || x.stab === "auto" || STAB_IDS.includes(x.stab))) w.stab = x.stab;
  if (typeof x.stufen === "boolean") w.stufen = x.stufen;
  w.wand = zahlIn(x.wand, SCHALE_START.wandMin, SCHALE_START.wandMax) ?? w.wand;
  return w;
}

const istTeil = (o: SzObjekt | undefined): o is Teil => o?.art === "koerper" || o?.art === "netz";
const istStab = (o: SzObjekt | undefined) => o?.art === "koerper" && o.erzeuger?.art === ARMIERUNGSSTAB;

/** Netz in Weltlage (Platzierung angewandt; Spiegelung dreht die Windung zurück). */
export function weltNetz(n: NetzDaten, m: Matrix4): NetzDaten {
  const P = n.positionen, aus = new Float32Array(P.length);
  for (let i = 0; i < P.length; i += 3) {
    const q = anwenden(m, [P[i], P[i + 1], P[i + 2]]);
    aus[i] = q[0];
    aus[i + 1] = q[1];
    aus[i + 2] = q[2];
  }
  const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  let I = n.indizes;
  if (det < 0) {
    I = new Uint32Array(n.indizes);
    for (let t = 0; t < I.length; t += 3) [I[t + 1], I[t + 2]] = [I[t + 2], I[t + 1]];
  }
  return { positionen: aus, indizes: I };
}

/** Sperrzonen aus den Platzhalter-Stäben der Armierung (Erzeuger „armierungsstab“: start, richtung, laenge, D, w):
 *  Zylinder um den Stab, verlängert um D an jedem Ende (Klebekammer, Kegel), Radius D/2·√2 + w (Tropfenspitze). */
export function sperrzonenAusSzene(s: Szene): Sperrzone[] {
  const aus: Sperrzone[] = [];
  const vec = (v: unknown): Vec3 | null => {
    const x = typeof v === "string" ? (() => { try { return JSON.parse(v) as unknown; } catch { return null; } })() : v;
    return Array.isArray(x) && x.length === 3 && x.every((y) => typeof y === "number" && Number.isFinite(y)) ? (x as Vec3) : null;
  };
  for (const o of s.objekte.values()) {
    if (!istStab(o) || o.art !== "koerper" || !o.erzeuger) continue;
    const p = o.erzeuger.parameter as Record<string, unknown>;
    const start = vec(p.start), r = vec(p.richtung);
    const L = Number(p.laenge), D = Number(p.D ?? p.d), w = Number(p.w ?? ZERLEGER_START.wand);
    if (!start || !r || !(L > 0) || !(D > 0)) continue;
    const l = Math.hypot(...r);
    if (!(l > 0)) continue;
    const e: Vec3 = [r[0] / l, r[1] / l, r[2] / l];
    const von = anwenden(o.platzierung, [start[0] - e[0] * D, start[1] - e[1] * D, start[2] - e[2] * D]);
    const bis = anwenden(o.platzierung, [start[0] + e[0] * (L + D), start[1] + e[1] * (L + D), start[2] + e[2] * (L + D)]);
    aus.push({ von, bis, radius: (D / 2) * Math.SQRT2 + (Number.isFinite(w) ? w : ZERLEGER_START.wand) });
  }
  return aus;
}

/** Schnittlagen aus Text: „150 300“, „150; 300“, „150,5“ (Komma = Dezimalzeichen). null = unlesbar. */
export function lagenLesen(t: string): number[] | null {
  const teile = t.trim().split(/[;\s]+/).filter(Boolean);
  const z = teile.map((x) => Number(x.replace(",", ".")));
  return z.every((x) => Number.isFinite(x)) ? z : null;
}
const lagenText = (v: readonly number[]) => v.map((x) => zahl(x, 2)).join("; ");

async function zerleger(k: Kontext) {
  const z0 = k.zustand();
  let werte = vorgabe();
  if (k.quelle === "nutzer" || k.vorgaben === "zuletzt") werte = werteAus(werte, vorgabenLesen(ZERLEGER_BEFEHL));
  let id: string | null = z0.auswahl.objekte.find((x) => istTeil(z0.szene.objekte.get(x)) && !istStab(z0.szene.objekte.get(x))) ?? null;

  // doppelt > 0: das Netz bestand aus Schalen, die sich durchdringen, und wurde vor dem Planen vereint (1.2)
  // schale: offene Fläche (1.2) – dann ist `v` null und der Plan steht in `schale` statt `plan`
  // fastDicht: das Netz ist fast dicht (schale.ts fastDicht) – geteilt wird es nur nach der Wahl „loecher=flaeche“
  let vorb: { schluessel: string; v: ZerlegerVorbereitung | null; schale: SchaleVorbereitung | null; koerper: boolean; doppelt: number; fastDicht?: { reparierenHilft: boolean } } | null = null;
  // Offene Wahl bei einem fast dichten Netz (nach rechnen()): Vorbereitung und ob Reparieren hilft
  let loecherWahl = null as LoecherWahl | null;
  let schale: SchaleStand | null = null;
  let plan: ZerlegerPlan | null = null, planFehler: string | null = null;
  // Letzter Plan und seine Eingaben: Antworten, die ihn nicht ändern (Ablage, abgelehnte Eingaben), planen nicht neu
  // (Prüffund: jede Antwort plante synchron im Hauptthread neu, mit Stab ≈ 1 s auch bei Taste l)
  let geplant: { eingaben: string; plan: ZerlegerPlan | null; schale: SchaleStand | null; fehler: string | null; loecherWahl: LoecherWahl | null } | null = null;
  // Fortschritt der Rechnungen im Netz-Worker (offene Fläche) in der Meldungszeile; danach, bei Fehler oder Esc
  // verschwindet er wieder, falls die Zeile noch ihm gehört
  let fortschrittMeldung: { text: string; art: "info"; fluechtig: true } | null = null;
  const esc = k.quelle === "nutzer" ? tr(" – Esc bricht ab") : "";
  const fortschritt = (kopf: string) => (anteil: number, text: string) => {
    meldung.value = fortschrittMeldung = { text: `${kopf}: ${text} … ${Math.round(100 * anteil).toLocaleString(gebiet())} %${esc}`, art: "info", fluechtig: true };
  };
  const fortschrittWeg = () => {
    if (fortschrittMeldung && meldung.peek() === fortschrittMeldung) meldung.value = null;
    fortschrittMeldung = null;
  };
  k.amEnde(() => {
    hilfslinien.value = [];
    hilfslinienFarbig.value = [];
    fortschrittWeg();
  });

  for (;;) {
    await rechnen();
    if (loecherWahl && werte.loecher === "abbrechen") {
      meldung.value = { text: tr`${fastDichtText(loecherWahl.sv, loecherWahl.reparierenHilft)} – abgebrochen, nichts geändert`, art: "info" };
      return;
    }
    const a: Antwort = await k.frage(frage());
    switch (a.art) {
      case "punkt": {
        const o = a.punkt.objekt ? k.zustand().szene.objekte.get(a.punkt.objekt) : undefined;
        if (!istTeil(o) || istStab(o)) {
          k.ablehnen(tr("Daneben – einen Netzkörper oder Körper anklicken"));
          continue;
        }
        if (o.gesperrt) {
          k.ablehnen(tr`„${o.name}“ ist gesperrt`);
          continue;
        }
        // Anderes Teil: Schnitte von Hand und die Wahl „Fast dicht“ gelten nur für das bisherige – sonst teilte ein
        // später gewähltes fast dichtes Teil ungefragt als Fläche (bzw. „abbrechen“ endete sofort). Eine Wahl vor dem
        // ersten Teil gilt für dieses.
        if (o.id !== id) werte = { ...werte, schnitte: [[], [], []], ...(werte.schnittart === "hand" && { schnittart: "auto" as const }), ...(id !== null && { loecher: "fragen" as const }) };
        id = o.id;
        continue;
      }
      case "wahl":
        if (!wahlAnwenden(a.gruppe ?? "", a.wert)) k.ablehnen(tr`„${a.gruppe ?? ""}=${a.wert}“ gibt es hier nicht`);
        continue;
      case "werte": {
        const neu = [...werte.bett] as Vec3;
        let grund: string | null = null;
        a.werte.slice(0, 3).forEach((x, i) => {
          if (x === undefined || Number.isNaN(x)) return;
          if (!(Number.isFinite(x) && x >= BETT_MIN && x <= BETT_MAX)) grund ??= tr`Bett ${"XYZ"[i]} ${zahl(x)} mm geht nicht (${BETT_MIN} … ${BETT_MAX})`;
          else neu[i] = x;
        });
        if (grund) k.ablehnen(grund);
        else werte = { ...werte, bett: neu };
        continue;
      }
      case "feld": {
        const g = feldAnwenden(a.feld, a.wert);
        if (g) k.ablehnen(g);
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
    schale = null;
    planFehler = null;
    loecherWahl = null;
    const s = k.zustand().szene;
    const o = id ? s.objekte.get(id) : undefined;
    if (!istTeil(o)) {
      id = null;
      hilfslinien.value = [];
      hilfslinienFarbig.value = [];
      return;
    }
    const schluessel = `${o.id}:${o.art === "koerper" ? o.handle : netzKennung(o)}:${o.platzierung.join(",")}`;
    const einstellungen: ZerlegerEinstellungen = {
      bett: werte.bett, rand: werte.rand, schnittart: werte.schnittart, schnitte: werte.schnitte, kanaele: werte.kanaele, halbzeug: werte.halbzeug, d: werte.d, anzahl: werte.anzahl,
      tiefe: werte.tiefe, sperrzonen: sperrzonenAusSzene(s),
      mittelebene: mittelebeneAus(werte.mittelebene), versetzt: werte.versetzt, stab: werte.stab, stufen: werte.stufen,
    };
    const eingaben = JSON.stringify([schluessel, o.name, einstellungen, werte.wand, werte.loecher]);
    if (geplant?.eingaben === eingaben && vorb?.schluessel === schluessel) {
      plan = geplant.plan;
      schale = geplant.schale;
      planFehler = geplant.fehler;
      loecherWahl = geplant.loecherWahl;
    } else {
      // Der Plan rechnet synchron (mit Stab auf großen Netzen Sekunden): erst „rechnet …“ zeigen lassen, wie relief
      await new Promise((r) => setTimeout(r, 0));
      k.signal.throwIfAborted();
      try {
        if (vorb?.schluessel !== schluessel) {
          const lokal: NetzDaten = o.art === "koerper" ? await k.kern.anfrage("tessellieren", { handle: o.handle, qualitaet: "export" }, { signal: k.signal }) : o.netz;
          const welt = weltNetz(lokal, o.platzierung);
          // Schalen, die sich durchdringen (zusammengesteckte STL): erst vereinen – sonst hält der Plan die
          // Überlappung für außen (keine Dübel, kein Stab durch die Fuge) und zählt ihr Volumen doppelt. Ein Netz,
          // das Manifold nicht nimmt, plant wie bisher und scheitert erst beim Übernehmen mit der genauen Meldung.
          let vereint: { netz: NetzDaten | null; doppelt: number } = { netz: null, doppelt: 0 };
          let offen: SchaleVorbereitung | null = null;
          let fast: { reparierenHilft: boolean } | null = null;
          try {
            vereint = await netzDienst().anfrage("schalen", { netz: welt, koerper: o.art === "koerper" }, { signal: k.signal });
          } catch (e) {
            // nur der Fehler des Netzes selbst (offen, ungültige Punkte) fällt auf den alten Weg zurück – Absturz
            // oder Speichermangel werden gemeldet und nicht gemerkt (nächste Eingabe versucht es neu)
            if (k.signal.aborted || !(e instanceof NetzFehler) || !e.reparierbar) throw e;
            // 1.2: offene Fläche (Rand ohne Gegenstück) → zuschneiden statt Körper schneiden (schale.ts). Ein fast
            // dichter Körper (Löcher) wird nicht still zur Fläche – er würde später hohl statt massiv: erst die Wahl.
            const sv = await netzDienst().anfrage("schaleVorbereiten", { netz: welt, name: o.name }, { signal: k.signal, fortschritt: fortschritt(tr`Zerlegen „${o.name}“`) });
            if (fastDicht(sv)) fast = { reparierenHilft: await reparierenHilft(welt, o.name) };
            if (sv.offeneKanten > 0) offen = sv;
          }
          vorb = offen
            ? { schluessel, v: null, schale: offen, koerper: false, doppelt: 0, ...(fast && { fastDicht: fast }) }
            : { schluessel, v: zerlegerVorbereiten(vereint.netz ?? welt, o.name), schale: null, koerper: !vereint.netz && o.art === "koerper", doppelt: vereint.netz ? vereint.doppelt : 0 };
        }
        if (vorb.schale && vorb.fastDicht && werte.loecher !== "flaeche") loecherWahl = { sv: vorb.schale, reparierenHilft: vorb.fastDicht.reparierenHilft };
        else if (vorb.schale) {
          const sp = schalePlanen(vorb.schale, { bett: werte.bett, rand: werte.rand, wand: werte.wand, schnittart: werte.schnittart, schnitte: werte.schnitte });
          // im Netz-Worker (ohne Worker in Schritten): die Oberfläche bleibt bedienbar, ein Abbruch greift sofort
          schale = { plan: sp, erg: await netzDienst().anfrage("schaleZuschnitt", { vorbereitung: vorb.schale, plan: sp }, { signal: k.signal, fortschritt: fortschritt(tr`Zerlegen „${o.name}“`) }) };
        } else plan = zerlegerPlanen(vorb.v!, { ...einstellungen, signal: k.signal });
      } catch (e) {
        if (k.signal.aborted) throw e;
        planFehler = e instanceof Error ? e.message : String(e);
      } finally {
        fortschrittWeg();
      }
      geplant = { eingaben, plan, schale, fehler: planFehler, loecherWahl };
    }
    hilfslinien.value = plan?.vorschau ?? schale?.plan.vorschau ?? []; // Schnittebenen, Dübelkreise
    hilfslinienFarbig.value = (plan?.fugen ?? schale?.erg.fugen ?? []).map((punkte) => ({ punkte, farbe: "fuge" as const })); // Schnittkonturen grün (wie bei der Armierung)
  }

  // ── Fragen ──
  // Schließt „Netz reparieren“ die Löcher? An einer Kopie im Netz-Worker ausprobiert (das Teil bleibt unverändert).
  async function reparierenHilft(welt: NetzDaten, name: string): Promise<boolean> {
    try {
      meldung.value = fortschrittMeldung = { text: tr`Zerlegen „${name}“: prüft, ob „Netz reparieren“ die Löcher schließt …${esc}`, art: "info", fluechtig: true };
      const r = await netzDienst().anfrage("reparieren", { netz: welt }, { signal: k.signal });
      return r.bericht.nachher.offeneKanten === 0;
    } catch (e) {
      if (k.signal.aborted || !(e instanceof NetzFehler)) throw e;
      return false;
    }
  }

  function frage(): Omit<Anforderung, "beantworten"> {
    if (loecherWahl) return loecherFrage(loecherWahl);
    if (schale) return schaleFrage(schale);
    const p = plan;
    const h = istHalbzeugId(werte.halbzeug) ? HALBZEUGE[werte.halbzeug] : null;
    const felder: Feld[] = [
      ...(["X", "Y", "Z"] as const).map((n, a): Feld => ({ id: `bett${n}`, name: tr`Bett ${n}`, einheit: "mm", wert: werte.bett[a], min: BETT_MIN, max: BETT_MAX, schritt: 1, startwert: ZERLEGER_START.bett[a] })),
      { id: "rand", name: tr("Rand"), einheit: "mm", wert: werte.rand, min: 0, max: 50, schritt: 0.5, startwert: ZERLEGER_START.rand, ort: "seite", abschnitt: tr("Bett") },
    ];
    if (werte.schnittart === "hand")
      (["X", "Y", "Z"] as const).forEach((n, a) => felder.push({ id: `schnitte${n}`, name: tr`Schnitte quer zu ${n}`, art: "text", text: lagenText(werte.schnitte[a]), platzhalter: tr("keine – z. B. 150; 300"), ort: "seite", abschnitt: tr("Schnitte") }));
    if (werte.kanaele === "duebel")
      felder.push(
        { id: "d", name: tr("Dübel-Ø (gemessen)"), einheit: "mm", wert: werte.d, min: 2, max: 30, schritt: 0.05, startwert: h?.d ?? 8, ort: "seite", abschnitt: tr("Dübel") },
        { id: "anzahl", name: tr("Dübel je Fläche"), wert: werte.anzahl, min: 1, max: 4, schritt: 1, startwert: ZERLEGER_START.anzahl, ort: "seite", abschnitt: tr("Dübel") },
        { id: "tiefe", name: tr("Lochtiefe je Seite"), einheit: "mm", wert: werte.tiefe, min: 0, max: 200, schritt: 0.5, startwert: 0, platzhalter: "auto", ort: "seite", abschnitt: tr("Dübel") },
      );
    const achsName = (a: number) => "XYZ"[a];
    const opt = (wert: string, name: string, an: boolean, hinweis?: string, gesperrt?: string) => ({ wert, name, ...(an && { an: true }), ...(gesperrt ? { gesperrt: true, hinweis: gesperrt } : hinweis && { hinweis }) });
    // Gruppen, die gerade nicht wirken, bleiben sichtbar und wählbar (gesperrt: grau, der Wert gilt, sobald sie wirken) –
    // so nehmen Skripte die Optionen in beliebiger Reihenfolge (Prüffund: „fugen=…“ vor „mittelebene=…“ passte nicht)
    const ohneDuebel = werte.kanaele !== "duebel" ? tr("nur mit Kanälen „Dübel“ (k)") : undefined;
    const ohneMitte = werte.mittelebene === "aus" ? tr("nur mit Mittelebene (m)") : undefined;
    const gruppen: WahlGruppe[] = [
      { id: "schnitt", name: tr("Schnitte"), taste: "s", optionen: [opt("auto", tr("Auto-Raster"), werte.schnittart === "auto", tr("Wenigste Teile, gleich groß")), opt("hand", tr("von Hand"), werte.schnittart === "hand", tr("Lagen je Achse rechts eintragen"))] },
      { id: "kanaele", name: tr("Kanäle"), taste: "k", optionen: [opt("duebel", tr("Dübel"), werte.kanaele === "duebel", tr("Dübellöcher an jeder Schnittfläche")), opt("keine", "keine", werte.kanaele === "keine", tr("Nur schneiden"))] },
      { id: "duebel", name: tr("Dübel"), taste: "d", kompakt: true, optionen: DUEBEL_IDS.map((x) => opt(x, HALBZEUGE[x].name, werte.halbzeug === x, HALBZEUGE[x].hinweis, ohneDuebel)) },
      { id: "ablage", name: tr("Ablage"), taste: "l", optionen: [opt("drucklage", tr("Drucklage"), werte.ablage === "drucklage", tr("Gedreht, flach nebeneinander")), opt("zusammen", "zusammen", werte.ablage === "zusammen", tr("Wie geschnitten"))] },
      {
        id: "mittelebene", name: tr("Mittelebene"), taste: "m", kompakt: true,
        optionen: [
          opt("aus", "aus", werte.mittelebene === "aus", tr("Nur das Raster")),
          opt("auto", "auto", werte.mittelebene === "auto", p?.mittelebene?.auto ? tr`Quer zu ${achsName(p.mittelebene.achse)} – dünnste Ausdehnung, beide Hälften liegen flach` : tr("Quer zur dünnsten Ausdehnung – beide Hälften liegen flach")),
          ...(["x", "y", "z"] as const).map((a, i) => opt(a, tr`quer zu ${"XYZ"[i]}`, werte.mittelebene === a, tr`Mittelebene quer zu ${"XYZ"[i]}`)),
        ],
      },
      { id: "fugen", name: tr("Fugen"), taste: "v", optionen: [opt("versetzt", "versetzt", werte.versetzt, tr("Wie Mauerwerk: keine Fuge geht durch beide Hälften"), ohneMitte), opt("durchgehend", "durchgehend", !werte.versetzt, tr("Beide Hälften an denselben Stellen geschnitten"), ohneMitte)] },
      {
        id: "stab", name: tr("Stab"), taste: "a", kompakt: true,
        optionen: [opt("aus", tr("kein Stab"), werte.stab === "aus", tr("Ohne Armierung")), opt("auto", "auto", werte.stab === "auto", tr("Größter CFK-Stab, der längs durch die Fugen passt")), ...STAB_IDS.map((x) => opt(x, HALBZEUGE[x].name, werte.stab === x, HALBZEUGE[x].hinweis))],
      },
      { id: "stufen", name: "Ø-Stufen", ort: "seite" as const, abschnitt: tr("Dübel"), optionen: [opt("auto", "auto", werte.stufen, tr("Schmale Flächen bekommen einen kleineren Ø aus dem Katalog"), ohneDuebel), opt("fest", "fest", !werte.stufen, tr("Nur der gewählte Dübel – sonst ohne"), ohneDuebel)] },
    ];
    const ziel = id ? k.zustand().szene.objekte.get(id) : undefined;
    const gesperrt = !!ziel?.gesperrt;
    let hinweis: string;
    if (gesperrt) hinweis = tr`„${ziel!.name}“ ist gesperrt – entsperren oder ein anderes Netz anklicken`;
    else if (!id) hinweis = tr("Netzkörper anklicken (oder vorher wählen) – Enter zerlegt");
    else if (p) {
      const [nx, ny, nz] = p.raster;
      const versetzt = p.versetzt ? tr` versetzt (${p.zellen.length} Zellen)` : "";
      const stab = p.stab ? tr` · Stab ${p.stab.halbzeug.name}` : "";
      hinweis = tr`Raster ${nx} × ${ny} × ${nz}${versetzt} · ${p.duebel.length} Dübel${stab}${p.ok ? tr(" – Enter zerlegt") : tr(" – Fehler, siehe Info")}`;
    } else hinweis = planFehler ? tr`Zerlegen geht so nicht: ${planFehler}` : tr("Netzkörper anklicken");
    // Für Skripte, die den Weg nicht kennen: Wand (nur offene Flächen) und die Wahl für fast dichte Netze, unter „Mehr“
    felder.push(wandFeld(true));
    gruppen.push(loecherGruppe("seite"));
    return { hinweis, punkt: true, felder, fertigErlaubt: !!p && !gesperrt, gruppen, info: infoZeilen() };
  }

  // ── Felder und Gruppen, die auf beiden Wegen angenommen werden (Kopf: Fern-Antworten gelten auf beiden Wegen) ──
  function wandFeld(fremd: boolean): Feld {
    return {
      id: "wand", name: fremd ? tr("Wand nach „Druckfertig“ (nur offene Flächen)") : tr("Wand nach „Druckfertig“"), einheit: "mm", wert: werte.wand, min: SCHALE_START.wandMin, max: SCHALE_START.wandMax, schritt: 0.1,
      startwert: SCHALE_START.wand, ort: "seite", abschnitt: tr("Offene Fläche"), ...(fremd && { erweitert: true as const }),
    };
  }
  function loecherGruppe(ort: "leiste" | "seite"): WahlGruppe {
    const o = (wert: Loecher, name: string, hinweis: string) => ({ wert, name, hinweis, ...(werte.loecher === wert && { an: true }) });
    return {
      id: "loecher", name: tr("Fast dicht"), ...(ort === "leiste" ? { taste: "f" } : { ort, abschnitt: tr("Fast dichte Netze"), erweitert: true as const }),
      optionen: [
        o("fragen", tr("erst fragen"), tr("Bei einem Netz mit wenigen Löchern erst nachfragen")),
        o("flaeche", tr("als Fläche teilen"), tr("Trotzdem als Fläche teilen – wird innen hohl, „Druckfertig“ verdickt die Haut")),
        o("abbrechen", "abbrechen", tr("Nichts ändern – z. B. erst „Netz reparieren“")),
      ],
    };
  }
  // Schalenweg: die Werte des Körperwegs, gesperrt unter „Mehr“ (wählbar, wirken nur bei geschlossenen Körpern)
  function koerperWerte(): { felder: Feld[]; gruppen: WahlGruppe[] } {
    const nur = tr("nur bei geschlossenen Körpern");
    const seite = { ort: "seite" as const, abschnitt: tr("Geschlossene Körper"), erweitert: true as const };
    const opt = (wert: string, name: string, an: boolean) => ({ wert, name, gesperrt: true, hinweis: nur, ...(an && { an: true }) });
    return {
      felder: [
        { id: "d", name: tr("Dübel-Ø (gemessen)"), einheit: "mm", wert: werte.d, min: 2, max: 30, schritt: 0.05, ...seite },
        { id: "anzahl", name: tr("Dübel je Fläche"), wert: werte.anzahl, min: 1, max: 4, schritt: 1, ...seite },
        { id: "tiefe", name: tr("Lochtiefe je Seite"), einheit: "mm", wert: werte.tiefe, min: 0, max: 200, schritt: 0.5, platzhalter: "auto", ...seite },
      ],
      gruppen: [
        { id: "kanaele", name: tr("Kanäle"), ...seite, optionen: [opt("duebel", tr("Dübel"), werte.kanaele === "duebel"), opt("keine", "keine", werte.kanaele === "keine")] },
        { id: "duebel", name: tr("Dübel"), kompakt: true, ...seite, optionen: DUEBEL_IDS.map((x) => opt(x, HALBZEUGE[x].name, werte.halbzeug === x)) },
        { id: "mittelebene", name: tr("Mittelebene"), kompakt: true, ...seite, optionen: MITTEL.map((m) => opt(m, m === "aus" || m === "auto" ? m : tr`quer zu ${m.toUpperCase()}`, werte.mittelebene === m)) },
        { id: "fugen", name: tr("Fugen"), ...seite, optionen: [opt("versetzt", "versetzt", werte.versetzt), opt("durchgehend", "durchgehend", !werte.versetzt)] },
        { id: "stab", name: tr("Stab"), kompakt: true, ...seite, optionen: [opt("aus", tr("kein Stab"), werte.stab === "aus"), opt("auto", "auto", werte.stab === "auto"), ...STAB_IDS.map((x) => opt(x, HALBZEUGE[x].name, werte.stab === x))] },
        { id: "stufen", name: "Ø-Stufen", ...seite, optionen: [opt("auto", "auto", werte.stufen), opt("fest", "fest", !werte.stufen)] },
      ],
    };
  }

  // ── Fast dichtes Netz: erst wählen ──
  // In der Oberfläche ohne Skript-Schreibweise (die Gruppe „Fast dicht“ steht in der Leiste, Taste F), fern mit
  function loecherAblehnung(w: LoecherWahl) {
    const wahl = k.quelle === "nutzer" ? tr("unter „Fast dicht“ (Taste F) wählen: als Fläche teilen oder abbrechen") : tr("bitte wählen: als Fläche teilen (loecher=flaeche) oder abbrechen (loecher=abbrechen)");
    return `${fastDichtText(w.sv, w.reparierenHilft)} – ${wahl}`;
  }
  function loecherFrage(w: LoecherWahl): Omit<Anforderung, "beantworten"> {
    const felder: Feld[] = [
      ...(["X", "Y", "Z"] as const).map((n, a): Feld => ({ id: `bett${n}`, name: tr`Bett ${n}`, einheit: "mm", wert: werte.bett[a], min: BETT_MIN, max: BETT_MAX, schritt: 1, startwert: ZERLEGER_START.bett[a] })),
      { id: "rand", name: tr("Rand"), einheit: "mm", wert: werte.rand, min: 0, max: 50, schritt: 0.5, startwert: ZERLEGER_START.rand, ort: "seite", abschnitt: tr("Bett") },
      wandFeld(false),
    ];
    const kw = koerperWerte();
    const info: InfoZeile[] = [
      { name: tr("Teil"), wert: tr`${zahl(w.sv.flaeche / 100, 0)} cm² Fläche, ${w.sv.offeneKanten.toLocaleString(gebiet())} offene Kanten, Löcher etwa ${zahl(w.sv.lochFlaeche / 100, 1)} cm²` },
      { name: tr("Als Fläche"), wert: tr("Stücke ohne Dübel, innen hohl – „Druckfertig“ mit „ganze Gruppe“ verdickt die Haut zur Wand") },
      { name: tr("Reparieren"), wert: w.reparierenHilft ? tr("„Netz reparieren“ schließt die Löcher – danach wird das Teil massiv zerlegt (mit Dübeln)") : tr("„Netz reparieren“ schließt diese Löcher nicht – massiv zerlegen geht so nicht") },
    ];
    return { hinweis: tr`${fastDichtText(w.sv, w.reparierenHilft)} – wählen: als Fläche teilen oder abbrechen`, punkt: true, felder: [...felder, ...kw.felder], fertigErlaubt: true, gruppen: [loecherGruppe("leiste"), ...kw.gruppen], info };
  }

  function infoZeilen(): InfoZeile[] {
    const p = plan;
    const z: InfoZeile[] = [];
    if (!p) {
      if (planFehler) z.push({ name: tr("Fehler"), wert: planFehler });
      z.push({ name: tr("Bett"), wert: tr`${werte.bett.map((x) => zahl(x, 0)).join(" × ")} mm (Startwert ${STARTWERTE.zerleger.bettX} × ${STARTWERTE.zerleger.bettY} × ${STARTWERTE.zerleger.bettZ})` });
      return z;
    }
    const o = id ? k.zustand().szene.objekte.get(id) : undefined;
    if (o?.gesperrt) z.push({ name: tr("Gesperrt"), wert: tr`„${o.name}“ ist gesperrt – Zerlegen erst nach dem Entsperren` });
    for (const f of p.fehler) z.push({ name: tr("Fehler"), wert: f });
    const g = p.max.map((x, a) => x - p.min[a]);
    z.push({ name: tr("Netz"), wert: tr`${g.map((x) => zahl(x, 0)).join(" × ")} mm · ${zahl(p.volumen / 1000, 1)} cm³` });
    z.push({ name: tr("Bett nutzbar"), wert: tr`${p.nutz.map((x) => zahl(x, 0)).join(" × ")} mm (Rand ${zahl(p.rand)} je Seite)` });
    const sch = p.schnitte.map((c, a) => (c.length ? `${"XYZ"[a]} ${c.map((x) => zahl(x, 1)).join("; ")}` : "")).filter(Boolean);
    z.push({ name: tr("Schnitte"), wert: sch.length ? sch.join(" · ") : tr("keine – passt schon") });
    if (p.mittelebene) z.push({ name: tr("Mittelebene"), wert: tr`quer zu ${"XYZ"[p.mittelebene.achse]} bei ${zahl(p.mittelebene.lage, 1)}${p.mittelebene.auto ? tr` (dünnste Ausdehnung ${zahl(p.mittelebene.dicke, 1)} mm)` : ""} – Hälften in Drucklage auf der Schnittfläche (ist eine ebene Außenseite größer, auf ihr)` });
    if (p.versetzt) z.push({ name: tr("Versetzt"), wert: p.versetzt.map((c, a) => (c.length ? `${"XYZ"[a]} ${c.map((x) => zahl(x, 1)).join("; ")}` : "")).filter(Boolean).join(" · ") + tr(" (Schicht über der Mittelebene)") });
    if (p.stab) z.push({ name: tr("Stab"), wert: tr`${p.stab.halbzeug.name} × ${zahl(p.stab.laenge, 0)} mm (${p.stab.zuschnitt}) – Kanal Ø ${zahl(p.stab.mass.D, 2)} achteckig${p.stab.laengsfase ? tr` mit Längsfase ${zahl(p.stab.laengsfase, 2)}` : ""}, Wand ≥ ${zahl(p.stab.wand, 1)} mm – ${stabOrt(p.stab)}` });
    if (p.kanaele === "duebel") {
      const m = p.mass;
      z.push({ name: "Loch-Ø", wert: tr`${zahl(m.stehend.D, 2)} stehend (rund) / ${zahl(m.liegend.D, 2)} liegend (Tropfen) · Startwerte, nicht eingemessen` });
      z.push({ name: tr("Dübel"), wert: p.duebel.length ? stifteText(p) : "keiner" });
      if (p.stufen.length > 1 && p.flaechen.length) {
        // Ø je Fläche: wie viele Inseln welchen Ø bekamen (und wie viele ohne)
        const zaehler = new Map<string, number>();
        for (const f of p.flaechen)
          for (const st of f.stufen) {
            const n = st === null ? "ohne" : `Ø${zahl(p.stufen[st].d)}`;
            zaehler.set(n, (zaehler.get(n) ?? 0) + 1);
          }
        if (zaehler.size) z.push({ name: tr("Ø je Fläche"), wert: [...zaehler].map(([n, c]) => `${c} × ${n}`).join(" · ") });
      }
    }
    const sz = sperrzonenAusSzene(k.zustand().szene).length;
    if (sz) z.push({ name: tr("Sperrzonen"), wert: tr`${sz} Stabkanal${sz === 1 ? "" : tr("äle")} der Armierung` });
    for (const w of p.warnungen) z.push({ name: tr("Warnung"), wert: w });
    for (const h of p.hinweise) z.push({ name: tr("Hinweis"), wert: h });
    if (vorb?.doppelt) z.push({ name: tr("Hinweis"), wert: schalenHinweis(p.name, vorb.doppelt) });
    return z;
  }

  function wahlAnwenden(gruppe: string, wert: string): boolean {
    switch (gruppe) {
      case "schnitt":
        if (wert !== "auto" && wert !== "hand") return false;
        // von Hand startet mit den Lagen des Auto-Rasters
        // (ohne die Mittelebene – die setzt der Plan selbst)
        werte = { ...werte, schnittart: wert, ...(wert === "hand" && plan && !werte.schnitte.some((c) => c.length) && { schnitte: plan.schnitte.map((c, a) => c.filter((x) => !(plan!.mittelebene && a === plan!.mittelebene.achse && x === plan!.mittelebene.lage)).map((x) => Math.round(x * 100) / 100)) as Schnitte }) };
        if (wert === "hand" && schale && !werte.schnitte.some((c) => c.length)) werte = { ...werte, schnitte: schale.plan.schnitte.map((c) => c.map((x) => Math.round(x * 100) / 100)) as Schnitte };
        return true;
      case "kanaele":
        if (wert !== "duebel" && wert !== "keine") return false;
        werte = { ...werte, kanaele: wert };
        return true;
      case "duebel":
        if (!DUEBEL_IDS.includes(wert)) return false;
        werte = { ...werte, halbzeug: wert, d: HALBZEUGE[wert].d };
        return true;
      case "ablage":
        if (wert !== "drucklage" && wert !== "zusammen") return false;
        werte = { ...werte, ablage: wert };
        return true;
      case "mittelebene":
        if (!(MITTEL as readonly string[]).includes(wert)) return false;
        werte = { ...werte, mittelebene: wert as Mittelwahl };
        return true;
      case "fugen":
        if (wert !== "versetzt" && wert !== "durchgehend") return false;
        werte = { ...werte, versetzt: wert === "versetzt" };
        return true;
      case "stab":
        if (wert !== "aus" && wert !== "auto" && !STAB_IDS.includes(wert)) return false;
        werte = { ...werte, stab: wert };
        return true;
      case "stufen":
        if (wert !== "auto" && wert !== "fest") return false;
        werte = { ...werte, stufen: wert === "auto" };
        return true;
      case "loecher":
        if (!(LOECHER as readonly string[]).includes(wert)) return false;
        werte = { ...werte, loecher: wert as Loecher };
        return true;
    }
    return false;
  }

  // Feld der Seite (oder Bett-Feld per „bettX=…“) – Ablehnungsgrund oder null
  function feldAnwenden(feld: string, wert: unknown): string | null {
    const bett = ["bettX", "bettY", "bettZ"].indexOf(feld);
    if (bett >= 0 && typeof wert === "number") {
      if (!(wert >= BETT_MIN && wert <= BETT_MAX)) return tr`Bett ${"XYZ"[bett]} ${zahl(wert)} mm geht nicht (${BETT_MIN} … ${BETT_MAX})`;
      const b = [...werte.bett] as Vec3;
      b[bett] = wert;
      werte = { ...werte, bett: b };
      return null;
    }
    const schnitt = ["schnitteX", "schnitteY", "schnitteZ"].indexOf(feld);
    if (schnitt >= 0 && typeof wert === "string") {
      const l = lagenLesen(wert);
      if (!l) return tr`„${wert}“: Lagen in mm, getrennt durch Leerzeichen oder Semikolon`;
      const s = werte.schnitte.map((c) => [...c]) as Schnitte;
      s[schnitt] = l;
      werte = { ...werte, schnittart: "hand", schnitte: s };
      return null;
    }
    const grenzen: Record<string, [number, number, string]> = { rand: [0, 50, tr("Rand")], d: [2, 30, tr("Dübel-Ø")], anzahl: [1, 4, tr("Dübel je Fläche")], tiefe: [0, 200, tr("Lochtiefe")], wand: [SCHALE_START.wandMin, SCHALE_START.wandMax, tr("Wand")] };
    const gz = grenzen[feld];
    if (gz && typeof wert === "number") {
      if (!(wert >= gz[0] && wert <= gz[1])) return tr`${gz[2]} ${zahl(wert)} geht nicht (${zahl(gz[0])} … ${zahl(gz[1])})`;
      werte = { ...werte, [feld]: feld === "anzahl" ? Math.round(wert) : wert };
      return null;
    }
    return tr`Feld „${feld}“ passt hier nicht`;
  }

  // ── Übernehmen (ein Schritt) ──
  async function fertig(): Promise<boolean> {
    if (loecherWahl) return (k.ablehnen(loecherAblehnung(loecherWahl)), false);
    if (schale) return schaleFertig(schale);
    const p = plan, v = vorb?.v ? { ...vorb, v: vorb.v } : null;
    if (!p || !v) return (k.ablehnen(planFehler ?? tr("Erst einen Netzkörper wählen")), false);
    if (!p.ok) return (k.ablehnen(p.fehler[0]), false);
    const z = k.zustand();
    const o = id ? z.szene.objekte.get(id) : undefined;
    if (!istTeil(o)) return (k.ablehnen(tr("Das Netz ist nicht mehr da")), false);
    if (o.gesperrt) return (k.ablehnen(tr`„${o.name}“ ist gesperrt – erst entsperren`), false);
    meldung.value = { text: tr`Zerlegen: „${o.name}“ in ${p.zellen.length} Zellen (Raster ${p.raster.join(" × ")}${p.versetzt ? " versetzt" : ""}) …`, art: "info" };
    let erg;
    try {
      erg = await netzDienst().anfrage("zerlegen", { netz: v.v.netz, plan: p, koerper: v.koerper }, { signal: k.signal });
    } catch (e) {
      if (k.signal.aborted) throw e;
      const text = e instanceof Error ? e.message : String(e);
      meldung.value = { text: tr`Zerlegen: ${text} – nichts geändert`, art: "fehler" };
      k.ablehnen(text);
      return false;
    }
    if (erg.fehler.length) {
      meldung.value = { text: tr`Zerlegen: ${erg.fehler.join(" · ")} – nichts geändert`, art: "fehler" };
      k.ablehnen(erg.fehler[0]);
      return false;
    }
    if (!erg.teile.length) return (k.ablehnen(tr("Kein Teil übrig")), false);
    const mitte: Vec3 = [(p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, 0];
    const lagen = teileAblegen(erg.teile, werte.ablage, mitte);
    const gruppe = { id: neueId("g"), name: tr`${o.name} zerlegt`, offen: false, ...(o.gruppe !== undefined && { eltern: o.gruppe }) };
    let szene: Szene = { ...z.szene, gruppen: [...z.szene.gruppen, gruppe] };
    // Haut (netz/haut.ts): die Teile sind Schnitt- und Verbindungsstücke neuer Netze – ohne Haut
    const neu: NetzObjekt[] = erg.teile.map((t, i) => ({
      ...netzObjekt(`${o.name} ${t.nr}`, t.netz, { platzierung: lagen[i], gruppe: gruppe.id }),
      ...(o.farbe !== undefined && { farbe: o.farbe }),
      druckbar: o.druckbar,
    }));
    for (const x of neu) szene = mitObjekt(szene, x);
    szene = ohneObjekte(szene, [o.id]);
    k.uebernehmen(tr`${o.name} zerlegen (${neu.length} Teile)`, { szene, auswahl: { objekte: neu.map((x) => x.id), teile: [] } });
    if (k.quelle === "nutzer")
      vorgabenMerken(ZERLEGER_BEFEHL, {
        bettX: werte.bett[0], bettY: werte.bett[1], bettZ: werte.bett[2], rand: werte.rand, kanaele: werte.kanaele, halbzeug: werte.halbzeug, d: werte.d, anzahl: werte.anzahl, tiefe: werte.tiefe, ablage: werte.ablage,
        mittelebene: werte.mittelebene, versetzt: werte.versetzt, stab: werte.stab, stufen: werte.stufen, wand: werte.wand,
      });
    const warn = [...p.warnungen, ...erg.warnungen];
    const teileText = tr`„${o.name}“ in ${neu.length} Teile zerlegt (${werte.ablage === "drucklage" ? tr("in Drucklage") : tr("wie geschnitten")})`;
    const duebel = p.kanaele === "duebel" && p.duebel.length ? stifteText(p) : "";
    const stab = p.stab ? tr`Stab ${p.stab.halbzeug.name} × ${zahl(p.stab.laenge, 0)} mm (${p.stab.zuschnitt})` : "";
    meldung.value = { text: [teileText, duebel, stab, v.doppelt ? schalenHinweis(p.name, v.doppelt) : "", ...warn.map((w) => tr`Warnung: ${w}`)].filter(Boolean).join(" · "), art: warn.length ? "warnung" : "info" };
    return true;
  }

  // ── Offene Fläche (1.2, schale.ts): eigene Leiste – Schnitte, Ablage und die Wand für „Druckfertig“ ──
  function schaleFrage(sch: SchaleStand): Omit<Anforderung, "beantworten"> {
    const p = sch.plan, e = sch.erg;
    const felder: Feld[] = [
      ...(["X", "Y", "Z"] as const).map((n, a): Feld => ({ id: `bett${n}`, name: tr`Bett ${n}`, einheit: "mm", wert: werte.bett[a], min: BETT_MIN, max: BETT_MAX, schritt: 1, startwert: ZERLEGER_START.bett[a] })),
      { id: "rand", name: tr("Rand"), einheit: "mm", wert: werte.rand, min: 0, max: 50, schritt: 0.5, startwert: ZERLEGER_START.rand, ort: "seite", abschnitt: tr("Bett") },
      wandFeld(false),
    ];
    if (werte.schnittart === "hand")
      (["X", "Y", "Z"] as const).forEach((n, a) => felder.push({ id: `schnitte${n}`, name: tr`Schnitte quer zu ${n}`, art: "text", text: lagenText(werte.schnitte[a]), platzhalter: tr("keine – z. B. 150; 300"), ort: "seite", abschnitt: tr("Schnitte") }));
    const opt = (wert: string, name: string, an: boolean, hinweis: string) => ({ wert, name, ...(an && { an: true }), hinweis });
    const gruppen: WahlGruppe[] = [
      { id: "schnitt", name: tr("Schnitte"), taste: "s", optionen: [opt("auto", tr("Auto-Raster"), werte.schnittart === "auto", tr("Wenigste Stücke, gleich groß")), opt("hand", tr("von Hand"), werte.schnittart === "hand", tr("Lagen je Achse rechts eintragen"))] },
      { id: "ablage", name: tr("Ablage"), taste: "l", optionen: [opt("drucklage", tr("Drucklage"), werte.ablage === "drucklage", tr("Größte Ausdehnung flach, nebeneinander")), opt("zusammen", "zusammen", werte.ablage === "zusammen", tr("Wie geschnitten"))] },
    ];
    const ziel = id ? k.zustand().szene.objekte.get(id) : undefined;
    const gesperrt = !!ziel?.gesperrt;
    const ok = p.ok && !e.fehler.length;
    const [nx, ny, nz] = p.raster;
    const hinweis = gesperrt
      ? tr`„${ziel!.name}“ ist gesperrt – entsperren oder ein anderes Teil anklicken`
      : e.teile.length === 1
        ? tr`Offene Fläche: Raster ${nx} × ${ny} × ${nz} · 1 Stück für ${zahl(werte.wand)} mm Wand${ok ? tr(" – Enter teilt") : tr(" – Fehler, siehe Info")}`
        : tr`Offene Fläche: Raster ${nx} × ${ny} × ${nz} · ${e.teile.length} Stücke für ${zahl(werte.wand)} mm Wand${ok ? tr(" – Enter teilt") : tr(" – Fehler, siehe Info")}`;
    const info: InfoZeile[] = [];
    if (gesperrt) info.push({ name: tr("Gesperrt"), wert: tr`„${ziel!.name}“ ist gesperrt – Zerlegen erst nach dem Entsperren` });
    for (const f of [...p.fehler, ...e.fehler]) info.push({ name: tr("Fehler"), wert: f });
    const g = p.max.map((x, a) => x - p.min[a]);
    info.push({ name: tr("Teil"), wert: tr`offene Fläche ${g.map((x) => zahl(x, 0)).join(" × ")} mm · ${zahl(p.flaeche / 100, 0)} cm²` });
    info.push({ name: tr("Bett nutzbar"), wert: tr`${p.nutz.map((x) => zahl(x, 0)).join(" × ")} mm (Rand ${zahl(p.rand)} je Seite)` });
    info.push({ name: tr("Stück höchstens"), wert: tr`${p.zelleMax.map((x) => zahl(x, 1)).join(" × ")} mm vor „Druckfertig“ (je Richtung ${zahl(p.zugabe, 1)} mm Platz für die Wand)` });
    const sch2 = p.schnitte.map((c, a) => (c.length ? `${"XYZ"[a]} ${c.map((x) => zahl(x, 1)).join("; ")}` : "")).filter(Boolean);
    info.push({ name: tr("Schnitte"), wert: sch2.length ? sch2.join(" · ") : tr("keine – passt schon") });
    for (const w of [...p.warnungen, ...e.warnungen]) info.push({ name: tr("Warnung"), wert: w });
    for (const h of p.hinweise) info.push({ name: tr("Hinweis"), wert: h });
    // Werte des Körperwegs und die Wahl für fast dichte Netze, unter „Mehr“ (Kopf: Fern-Antworten gelten auf beiden Wegen)
    const kw = koerperWerte();
    return { hinweis, punkt: true, felder: [...felder, ...kw.felder], fertigErlaubt: !gesperrt, gruppen: [...gruppen, ...kw.gruppen, loecherGruppe("seite")], info };
  }

  function schaleFertig(sch: SchaleStand): boolean {
    const p = sch.plan, e = sch.erg;
    const fehler = [...p.fehler, ...e.fehler];
    if (fehler.length) return (k.ablehnen(fehler[0]), false);
    const z = k.zustand();
    const o = id ? z.szene.objekte.get(id) : undefined;
    if (!istTeil(o)) return (k.ablehnen(tr("Das Teil ist nicht mehr da")), false);
    if (o.gesperrt) return (k.ablehnen(tr`„${o.name}“ ist gesperrt – erst entsperren`), false);
    if (!e.teile.length) return (k.ablehnen(tr("Kein Stück übrig")), false);
    const mitte: Vec3 = [(p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, 0];
    const lagen = teileAblegen(e.teile, werte.ablage, mitte);
    const gruppe = { id: neueId("g"), name: tr`${o.name} zerlegt`, offen: false, ...(o.gruppe !== undefined && { eltern: o.gruppe }) };
    let szene: Szene = { ...z.szene, gruppen: [...z.szene.gruppen, gruppe] };
    const neu: NetzObjekt[] = e.teile.map((t, i) => ({
      ...netzObjekt(`${o.name} ${t.nr}`, t.netz, { platzierung: lagen[i], gruppe: gruppe.id }),
      ...(o.farbe !== undefined && { farbe: o.farbe }),
      druckbar: o.druckbar,
    }));
    for (const x of neu) szene = mitObjekt(szene, x);
    szene = ohneObjekte(szene, [o.id]);
    k.uebernehmen(tr`${o.name} zerlegen (${neu.length} Teile)`, { szene, auswahl: { objekte: neu.map((x) => x.id), teile: [] } });
    if (k.quelle === "nutzer")
      vorgabenMerken(ZERLEGER_BEFEHL, { ...vorgabenLesen(ZERLEGER_BEFEHL), bettX: werte.bett[0], bettY: werte.bett[1], bettZ: werte.bett[2], rand: werte.rand, ablage: werte.ablage, wand: werte.wand });
    const warn = [...p.warnungen, ...e.warnungen];
    const artText = vorb?.fastDicht ? tr("fast geschlossen und wird als Fläche (innen hohl)") : tr("eine offene Fläche:");
    const ablageText = werte.ablage === "drucklage" ? tr("in Drucklage") : tr("wie geschnitten");
    const text = [
      neu.length === 1
        ? tr`„${o.name}“ ist ${artText} in 1 Stück geteilt (${ablageText}), je Stück Platz für ${zahl(werte.wand)} mm Wand`
        : tr`„${o.name}“ ist ${artText} in ${neu.length} Stücke geteilt (${ablageText}), je Stück Platz für ${zahl(werte.wand)} mm Wand`,
      tr`Weiter: „Druckfertig“ mit „ganze Gruppe“ und ${zahl(werte.wand)} mm Wand`,
      SCHALE_OHNE_DUEBEL,
      ...warn.map((w) => tr`Warnung: ${w}`),
    ];
    meldung.value = { text: text.join(" · "), art: warn.length ? "warnung" : "info" };
    return true;
  }
}

// Kennung eines Netzes ohne Hash (gleiche Arrays → gleicher Schlüssel)
const netzKennungen = new WeakMap<object, number>();
let netzZaehler = 0;
function netzKennung(o: Extract<SzObjekt, { art: "netz" }>): number {
  let n = netzKennungen.get(o.netz.positionen);
  if (n === undefined) netzKennungen.set(o.netz.positionen, (n = ++netzZaehler));
  return n;
}

let angemeldet = false;
export function zerlegerAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(ZERLEGER_BEFEHL, zerleger);
}
