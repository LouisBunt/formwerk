// Ausschnitt (früher Passprobe): Befehle „bearbeiten.ausschnitt“ (P) und
// „bearbeiten.ausschnitteEntfernen“ (nur Suche). Der Nutzer klickt eine Stelle an – Bohrung, Lochrand, Deckellippe, Zapfen –,
// Formwerk legt eine Box darum und löst aus JEDEM getroffenen Körper das Stück heraus: „Ausschnitt n · <Körper>“ als
// normaler, flacher Körper (exportierbar) in der Gruppe „Ausschnitte“, in Einbaulage rechts neben der Szene.
// Netzkörper werden über den Netz-Kern (manifold) geschnitten, ihr Stück bleibt ein Netz.
//
// Ablauf: Frage 1 „Stelle“ (Klick, vorgewählte Fläche/Kante oder Fern-Punkt) → Schleife bis Enter (Felder
// Breite/Tiefe/Höhe mit dem aktuellen Maß, Klick = neue Stelle, Klick ins Leere = Mitte verschieben, Rand R, Ganze
// Höhe H). Gerechnet wird nur nach einer Antwort, nie bei Mausbewegung: erst wenn der Kern fertig ist, steht die
// nächste Frage – mit Volumen und Warnungen („zerfällt“, „Überschneidung“) in der Info. Scheitert eine Rechnung,
// bleibt der letzte gültige Stand (k.ablehnen).
//
// Kern: geschnitten wird in WELT (boxschnitt.ts: inWelt, boxSchneiden mit Ebenen-Fang/ε-Band und Wiederholversuch).
// Jedes Handle geht sofort an k.belegen; freigegeben wird nie direkt (Eigentumsregel).

import { hilfslinien, vorschauKoerper, vorschauMatrix } from "../app/hilfen.ts";
import { Abbruch, type Anforderung, type Antwort, type InfoZeile, type Kontext, meldung, type Punkt, type WahlGruppe, type WahlOption } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { type Box, huelle } from "../daten/ablage.ts";
import type { Handle, Info, KernV2, Matrix4, Netz, Vec3 } from "../kern2/protokoll.ts";
import { netzDienst } from "../netz/dienst.ts";
import { netzObjekt } from "../netz/objekte.ts";
import type { NetzDaten } from "../netz/typen.ts";
import { auswahlBereinigen, mitObjekt, neueId, ohneObjekte, type Szene, type SzObjekt } from "../szene/szene.ts";
import {
  ablage,
  ausschnittGruppen,
  BEFEHL,
  BEFEHL_ENTFERNEN,
  boxAusKlick,
  boxKanten,
  boxMitMassen,
  boxMitteXY,
  boxNetz,
  boxPruefen,
  boxUm,
  boxZeile,
  DURCHDRINGUNG,
  FANG_FILTER,
  FERN_BOX,
  flaecheAmPunkt,
  ganzeHoehe,
  gleicheMasse,
  GRUPPE_NAME,
  istAusschnittGruppe,
  hinweisFrage1,
  hinweisFrage2,
  istAusschnitt,
  kandidaten,
  keineQuelleGrund,
  type Klick,
  type Koerper,
  type Netzkoerper,
  PAAR_MAX,
  type Quelle,
  quelleGeo,
  type QuelleGeo,
  quellPlan,
  type QuellPlan,
  RAND_VORGABE,
  randOptionen,
  ueberlappen,
  volumenText,
  wachsen,
  weltBox,
  zahl,
} from "./ausschnitt-plan.ts";
import { boxSchneiden, flaechenHuellen, inWelt, type SchnittErgebnis } from "./boxschnitt.ts";
import { anwenden } from "./mathe.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { inAllenSprachen, tr } from "../sprache/sprache.ts";

// Die Werkstatt behält ihr Wort („Netz“), „Geführt“ sagt „STL-Teil“ (befehle/fassung.ts) – der Wächter für die
// Alltagssprache liest diese Konstante nicht
const WERKSTATT_TEXTE = { netz: tr(" · Netz") } as const;

// Test-Haken: vorVersuch läuft vor jedem Schnitt-Versuch (darf werfen, z. B. geometrie_fehlgeschlagen)
export const ausschnittHaken: { vorVersuch?: (versuch: 0 | 1, quelle: string) => void } = {};

// ── Info und Netz der Originale (je Kern gemerkt) ────────────────────────────────────────────────────────

const MERK_INFO = 256;
const MERK_NETZ = 32;
interface Merker {
  infos: Map<Handle, Promise<Info>>;
  netze: Map<Handle, Promise<Netz>>;
}
const merker = new WeakMap<KernV2, Merker>();
function gemerkt<T>(m: Map<Handle, Promise<T>>, h: Handle, f: () => Promise<T>, max: number): Promise<T> {
  let p = m.get(h);
  if (p) {
    m.delete(h); // zuletzt benutzt nach hinten
    m.set(h, p);
    return p;
  }
  p = f();
  m.set(h, p);
  p.catch(() => m.get(h) === p && m.delete(h));
  if (m.size > max) m.delete(m.keys().next().value!);
  return p;
}
function merkerVon(kern: KernV2): Merker {
  let m = merker.get(kern);
  if (!m) merker.set(kern, (m = { infos: new Map(), netze: new Map() }));
  return m;
}
const lokalInfo = (kern: KernV2, h: Handle) => gemerkt(merkerVon(kern).infos, h, () => kern.anfrage("info", { handle: h }), MERK_INFO);
const lokalNetz = (kern: KernV2, h: Handle) => gemerkt(merkerVon(kern).netze, h, () => kern.anfrage("tessellieren", { handle: h, qualitaet: "vorschau" }), MERK_NETZ);

// Hülle eines Netzes (Punkte, optional mit Platzierung)
function netzHuelle(n: Pick<NetzDaten, "positionen">, m?: Matrix4): Box | null {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const p = n.positionen;
  for (let i = 0; i + 2 < p.length; i += 3) {
    const q = m ? anwenden(m, [p[i], p[i + 1], p[i + 2]]) : ([p[i], p[i + 1], p[i + 2]] as Vec3);
    for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], q[a])), (max[a] = Math.max(max[a], q[a]));
  }
  return Number.isFinite(min[0]) ? { min, max } : null;
}

// ── Zustand eines Laufs ──────────────────────────────────────────────────────────────────────────────────

interface Stand {
  box: Box | null; // gemeinsame Welt-Box
  punkt: Vec3 | null; // Stelle (Klick oder Fern-Punkt)
  klick: { punkt: Klick; objekt: string } | null; // letzte Auto-Box (Rand-Wechsel rechnet sie neu)
  bearbeitet: boolean; // Box seit dem Klick verändert (Felder, H, Mitte)
  rand: number;
}

interface Welt {
  o: Koerper;
  handle: Handle; // Körper in Weltlage (bei EINS das Original)
  info: Info;
  geo: QuelleGeo;
}
// Ein geschnittenes Stück: B-Rep (Handle in Weltlage) oder Netz (Weltlage)
type Stueck = {
  quelle: Quelle;
  box: Box; // Welt-Hülle des Stücks
  volumen: number;
  quellVolumen: number;
  platzierung: Matrix4; // Ablage rechts neben der Szene (reine Verschiebung)
  warnungen: string[];
} & ({ art: "koerper"; handle: Handle; qp: QuellPlan; wiederholt: boolean } | { art: "netz"; netz: NetzDaten });
// Stück vor der Ablage (verteilt über die beiden Arten)
type StueckRoh = Stueck extends infer T ? (T extends unknown ? Omit<T, "platzierung"> : never) : never;
interface Ergebnis {
  stand: Stand;
  stuecke: Stueck[];
  uebersprungen: string[];
  paare: string[]; // Überschneidungen
  vorschau: Handle | null;
  matrix: Matrix4 | null;
  leer: string | null; // kein Stück: warum (die Box gilt trotzdem – Maße oder Stelle ändern, Enter lehnt ab)
}

const hatCode = (e: unknown) => typeof (e as { code?: unknown } | null)?.code === "string";
const istAbbruch = (e: unknown, k: Kontext) => k.signal.aborted || e instanceof Abbruch || (e as { code?: unknown } | null)?.code === "abgebrochen";
const fehlerText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const schluessel = (b: Box) => [...b.min, ...b.max].map((v) => Math.round(v * 1e4)).join(",");

// ── Der Befehl ───────────────────────────────────────────────────────────────────────────────────────────

async function ausschnitt(k: Kontext) {
  const kern = k.kern;
  const o = () => ({ signal: k.signal });
  const mein = <T extends Handle>(h: T) => (k.belegen(h), h);
  const z0 = k.zustand();
  const kand = kandidaten(z0.szene, z0.auswahl.objekte);

  // ── Kern: Weltquellen, Schnitte, Prüfungen (je Lauf gemerkt) ──
  const welten = new Map<string, Promise<Welt | { fehler: string }>>();
  function welt(x: Koerper): Promise<Welt | { fehler: string }> {
    let p = welten.get(x.id);
    if (!p) {
      p = (async () => {
        let h: Handle;
        try {
          h = await inWelt(kern, x.handle, x.platzierung, { signal: k.signal, belegen: (y) => k.belegen(y) });
        } catch (e) {
          if (istAbbruch(e, k) || (e as { code?: unknown }).code !== "ungueltige_eingabe") throw e;
          return { fehler: tr`„${x.name}“ übersprungen (ungleichmäßig skaliert)` };
        }
        const original = h === x.handle;
        const info = original ? await lokalInfo(kern, h) : await kern.anfrage("info", { handle: h }, o());
        const netz = original ? await lokalNetz(kern, h) : await kern.anfrage("tessellieren", { handle: h, qualitaet: "vorschau" }, o());
        return { o: x, handle: h, info, geo: quelleGeo(x.id, x.name, info, flaechenHuellen(netz)) };
      })();
      welten.set(x.id, p);
      p.catch(() => welten.delete(x.id));
    }
    return p;
  }
  // Welt-Hülle einer Quelle (Körper: lokale Info, Netz: Punkte)
  const huelleVon = async (x: Quelle): Promise<Box | null> => {
    if (x.art === "netz") return netzHuelle(x.netz, x.platzierung);
    const li = await lokalInfo(kern, x.handle);
    return Number.isFinite(li.min[0]) ? weltBox(li, x.platzierung) : null;
  };
  const schnitte = new Map<string, Promise<SchnittErgebnis>>();
  function schneiden(w: Welt, qp: QuellPlan): Promise<SchnittErgebnis> {
    const s = `${w.o.id}|${w.handle}|${schluessel(qp.box)}|${qp.fest.map(Number).join("")}`;
    let p = schnitte.get(s);
    if (!p) {
      const haken = ausschnittHaken.vorVersuch;
      p = boxSchneiden(kern, w.handle, qp.box, { signal: k.signal, belegen: (h) => k.belegen(h), fest: qp.fest, ...(haken && { vorVersuch: (n: 0 | 1) => haken(n, w.o.id) }) });
      schnitte.set(s, p);
      p.catch(() => schnitte.delete(s));
    }
    return p;
  }
  const netzSchnitte = new Map<string, Promise<{ netz: NetzDaten; volumen: number; teile: number } | null>>();
  function netzSchneiden(x: Netzkoerper, box: Box) {
    const s = `${x.id}|${schluessel(box)}`;
    let p = netzSchnitte.get(s);
    if (!p) {
      p = (async () => {
        try {
          const r = await netzDienst().anfrage("boolean", { art: "schneiden", operanden: [{ netz: x.netz, matrix: [...x.platzierung] }, { netz: boxNetz(box) }] }, o());
          return { netz: r.netz, volumen: Math.abs(r.pruefung.volumen), teile: r.pruefung.teile };
        } catch (e) {
          if ((e as { code?: unknown }).code === "leer") return null; // die Box trifft das Netz nicht
          throw e;
        }
      })();
      netzSchnitte.set(s, p);
      p.catch(() => netzSchnitte.delete(s));
    }
    return p;
  }
  const paarMerker = new Map<string, Promise<number>>();
  const ueberschneidung = (a: Handle, b: Handle) => {
    const s = `${a}|${b}`;
    let p = paarMerker.get(s);
    if (!p) {
      p = (async () => {
        const r = mein((await kern.anfrage("boolean", { art: "schneiden", ziel: a, werkzeuge: [b] }, o())).koerper);
        const i = await kern.anfrage("info", { handle: r }, o());
        return i.koerper ? i.volumen : 0;
      })();
      paarMerker.set(s, p);
      p.catch(() => paarMerker.delete(s));
    }
    return p;
  };
  const gebacken = new Map<string, Promise<Handle>>();
  const einbacken = (h: Handle, m: Matrix4) => {
    const s = `${h}|${m.map((v) => Math.round(v * 1e6)).join(",")}`;
    let p = gebacken.get(s);
    if (!p) {
      p = kern.anfrage("einbacken", { handle: h, matrix: m }, o()).then((r) => mein(r.handle));
      gebacken.set(s, p);
      p.catch(() => gebacken.delete(s));
    }
    return p;
  };
  // Szenen-Hülle für die Ablage: alle sichtbaren Körper und Netze (auch ältere Ausschnitte – die neue Reihe beginnt
  // rechts davon). Einmal je Lauf, die Szene ändert sich währenddessen nicht.
  let szenenHuelle: Promise<Box | null> | null = null;
  const szeneBox = () =>
    (szenenHuelle ??= (async () => {
      const boxen: Box[] = [];
      for (const x of z0.szene.objekte.values()) {
        if ((x.art !== "koerper" && x.art !== "netz") || !x.sichtbar) continue;
        const b = await huelleVon(x);
        if (b) boxen.push(b);
      }
      return boxen.length ? huelle(boxen) : null;
    })());

  // Ein Stand → Schnitte → Prüfungen → Ablage → Vorschau. Trifft die Box nichts, gilt sie trotzdem (leer): ein
  // Fern-Punkt mit Vorgabe-Box kann dann noch Maße bekommen, ein Klick ins Leere verschiebt sichtbar die Box.
  async function rechnen(s: Stand): Promise<Ergebnis> {
    const box = s.box!;
    const leer = (grund: string, uebersprungen: string[] = []): Ergebnis => ({ stand: s, stuecke: [], uebersprungen, paare: [], vorschau: null, matrix: null, leer: grund });
    const roh: StueckRoh[] = [];
    const uebersprungen: string[] = [];
    for (const x of kand.quellen) {
      const h = await huelleVon(x);
      if (!h || !ueberlappen(h, box)) continue;
      if (x.art === "netz") {
        const r = await netzSchneiden(x, box);
        if (!r) continue;
        const b = netzHuelle(r.netz);
        if (!b) continue;
        const quellVolumen = Math.abs((await netzDienst().anfrage("masse", { netz: x.netz }, o())).volumen);
        roh.push({ art: "netz", quelle: x, netz: r.netz, box: b, volumen: r.volumen, quellVolumen, warnungen: r.teile > 1 ? [tr`„${x.name}“ zerfällt in ${r.teile} Teile`] : [] });
        continue;
      }
      const w = await welt(x);
      if ("fehler" in w) {
        uebersprungen.push(w.fehler);
        continue;
      }
      if (!ueberlappen({ min: w.info.min, max: w.info.max }, box)) continue;
      const qp = quellPlan(box, w.geo);
      const r = await schneiden(w, qp);
      if (!r.handle) continue;
      const warnungen: string[] = [];
      if (r.wiederholt) warnungen.push(tr`Schnitt mit ${zahl(0.05)} mm Versatz wiederholt`);
      if (r.info.koerper > 1) warnungen.push(tr`„${x.name}“ zerfällt in ${r.info.koerper} Teile`);
      roh.push({ art: "koerper", quelle: x, handle: r.handle, qp, wiederholt: r.wiederholt, box: { min: [...r.info.min], max: [...r.info.max] }, volumen: r.info.volumen, quellVolumen: w.info.volumen, warnungen });
    }
    if (!roh.length) return leer(uebersprungen[0] ?? tr("Box trifft keinen Körper"), uebersprungen);
    // Paar-Prüfung in Welt (wo die Stücke herkommen), B-Rep, höchstens 4 Quellen
    const paare: string[] = [];
    const vorne = roh.filter((x): x is Extract<StueckRoh, { art: "koerper" }> => x.art === "koerper").slice(0, PAAR_MAX);
    for (let a = 0; a < vorne.length; a++)
      for (let b = a + 1; b < vorne.length; b++) {
        if (!ueberlappen(vorne[a].box, vorne[b].box)) continue;
        const v = await ueberschneidung(vorne[a].handle, vorne[b].handle);
        if (v > DURCHDRINGUNG) paare.push(tr`„${vorne[a].quelle.name}“ und „${vorne[b].quelle.name}“ überschneiden sich (${zahl(v, v < 10 ? 2 : 0)} mm³)`);
      }
    const matrizen = ablage(await szeneBox(), roh.map((x) => ({ id: x.quelle.id, box: x.box })));
    const stuecke = roh.map((x, i) => ({ ...x, platzierung: matrizen[i] }) as Stueck);
    // Vorschau dort, wo Enter die Stücke hinlegt (B-Rep): ein Stück mit seiner Platzierung, mehrere eingebacken und
    // vereint. Netz-Stücke zeigt die Box (Hilfslinien).
    const koerper = stuecke.filter((x): x is Extract<Stueck, { art: "koerper" }> => x.art === "koerper");
    let vorschau: Handle | null = null, matrix: Matrix4 | null = null;
    if (koerper.length === 1) [vorschau, matrix] = [koerper[0].handle, koerper[0].platzierung];
    else if (koerper.length > 1) {
      const hs = await Promise.all(koerper.map((x) => einbacken(x.handle, x.platzierung)));
      vorschau = mein((await kern.anfrage("boolean", { art: "vereinen", ziel: hs[0], werkzeuge: hs.slice(1) }, o())).koerper);
    }
    return { stand: s, stuecke, uebersprungen, paare, vorschau, matrix, leer: null };
  }

  // ── Anzeige ──
  const anzeigen = (e: Ergebnis) => {
    vorschauKoerper.value = e.vorschau;
    vorschauMatrix.value = e.matrix;
    hilfslinien.value = e.stuecke.length ? e.stuecke.flatMap((x) => boxKanten(x.art === "koerper" ? x.qp.box : e.stand.box!)) : boxKanten(e.stand.box!);
  };
  k.amEnde(() => {
    hilfslinien.value = [];
    vorschauKoerper.value = null;
    vorschauMatrix.value = null;
  });

  let ergebnis: Ergebnis | null = null;
  const anfang: Stand = { box: null, punkt: null, klick: null, bearbeitet: false, rand: RAND_VORGABE };

  // Neuen Stand rechnen; gelingt es, gilt er (true), sonst bleibt der alte und die Antwort wird abgelehnt
  async function versuchen(s: Stand): Promise<boolean> {
    const zuKlein = boxPruefen(s.box!);
    if (zuKlein) return (k.ablehnen(zuKlein), false);
    let e: Ergebnis;
    try {
      e = await rechnen(s);
    } catch (f) {
      if (istAbbruch(f, k) || !hatCode(f)) throw f;
      const text = tr`Schnitt ging nicht: ${fehlerText(f)} – der letzte gültige Ausschnitt bleibt`;
      meldung.value = { text, art: "fehler" };
      return (k.ablehnen(text), false);
    }
    ergebnis = e;
    anzeigen(e);
    return true;
  }

  // Klick (oder Fern-Punkt) → neuer Stand; Text = Ablehnung
  async function klickAuswerten(pt: Punkt | (Klick & { objekt?: string }), s: Stand, naehe = true): Promise<Stand | string> {
    if (!pt.objekt) {
      if (k.quelle === "fern" || !s.box) return { ...s, box: boxUm(pt.p, FERN_BOX), punkt: [...pt.p], klick: null, bearbeitet: false };
      return { ...s, box: boxMitteXY(s.box, pt.p), bearbeitet: true };
    }
    const x = kand.quellen.find((y) => y.id === pt.objekt);
    if (!x) return keineQuelleGrund(z0.szene.objekte.get(pt.objekt), z0.szene, kand.gewaehlt);
    if (x.art === "netz") {
      // Netzkörper: Box um den Punkt (Vorgabe-Größe), ohne Flächen-Auswertung
      return { ...s, box: boxUm(pt.p, FERN_BOX), punkt: [...pt.p], klick: null, bearbeitet: false };
    }
    const [info, netz] = await Promise.all([lokalInfo(kern, x.handle), lokalNetz(kern, x.handle)]);
    // Ein echter Klick (oder Fern-Punkt mit Objekt): trägt die angegebene Fläche den Punkt nicht oder fehlt der Tag,
    // gilt die Fläche, auf der er liegt. Kanten-Treffer und vorgewählte Teile bleiben, wie sie sind.
    const kante = pt.tag !== undefined && info.kanten.some((e) => e.tag === pt.tag);
    const tag = naehe && !kante ? (flaecheAmPunkt(pt.p, netz, x.platzierung, pt.tag) ?? pt.tag) : pt.tag;
    const klick: Klick = { p: [...pt.p], ...(pt.fang !== undefined && { fang: pt.fang }), ...(tag !== undefined && { tag }), ...(!naehe && { naehe: false }) };
    const kb = boxAusKlick(klick, { info, platzierung: x.platzierung, netz }, s.rand);
    return { ...s, box: kb.box, punkt: [...pt.p], klick: { punkt: klick, objekt: x.id }, bearbeitet: false };
  }
  const ablehnenOder = async (r: Stand | string) => (typeof r === "string" ? (k.ablehnen(r), false) : versuchen(r));

  // Vorgewählte Fläche oder Kante = erster Klick (an ihrem Schwerpunkt bzw. ihrer Mitte)
  const teil = z0.auswahl.teile[0];
  if (teil) {
    const x = kand.quellen.find((y) => y.id === teil.objekt);
    if (!x) k.ablehnen(keineQuelleGrund(z0.szene.objekte.get(teil.objekt), z0.szene, kand.gewaehlt));
    else if (x.art === "koerper") {
      const li = await lokalInfo(kern, x.handle);
      const m = (teil.art === "flaeche" ? li.flaechen : li.kanten).find((t) => t.tag === teil.tag)?.mitte;
      if (m) await ablehnenOder(await klickAuswerten({ p: anwenden(x.platzierung, m), objekt: x.id, tag: teil.tag }, anfang, false));
    }
  }

  for (;;) {
    const e = ergebnis as Ergebnis | null;
    const s = e?.stand ?? anfang;
    const a: Antwort = await k.frage(e ? frage2(e) : frage1());
    switch (a.art) {
      case "punkt":
        await ablehnenOder(await klickAuswerten(a.punkt, s));
        continue;
      case "werte": {
        if (!e || !s.box) {
          k.ablehnen(tr("Erst die Stelle anklicken"));
          continue;
        }
        // der Nutzer bestätigt die angezeigten Maße → fertig (Skripte sagen „fertig“ ausdrücklich)
        if (k.quelle !== "fern" && gleicheMasse(a.werte, s.box)) {
          if (fertig(e)) return;
          continue;
        }
        if (!a.werte.every((v) => Number.isFinite(v) && v > 0)) {
          k.ablehnen(tr("Maße müssen größer als 0 sein"));
          continue;
        }
        await versuchen({ ...s, box: boxMitMassen(s.box, a.werte), bearbeitet: true });
        continue;
      }
      case "wahl": {
        if (!e || !s.box) {
          k.ablehnen(tr("Erst die Stelle anklicken"));
          continue;
        }
        if (a.gruppe === undefined) {
          if (a.wert === "hoehe") await versuchen({ ...s, box: ganzeHoehe(s.box, await quellenHuellen(e)), bearbeitet: true });
          else k.ablehnen(tr`Option „${a.wert}“ gibt es hier nicht`);
          continue;
        }
        if (a.gruppe === "rand") {
          const r = Number(a.wert);
          if (!(r >= 0 && r <= 20)) {
            k.ablehnen(tr`Rand „${a.wert}“ geht nicht (0 … 20 mm)`);
            continue;
          }
          const n = { ...s, rand: r };
          if (s.klick && !s.bearbeitet) {
            const neu = await klickAuswerten({ ...s.klick.punkt, objekt: s.klick.objekt }, n, s.klick.punkt.naehe !== false);
            await ablehnenOder(neu);
          } else await versuchen({ ...n, box: wachsen(s.box, r - s.rand) });
          continue;
        }
        k.ablehnen(tr`„${a.gruppe}=${a.wert}“ gibt es hier nicht`);
        continue;
      }
      case "fertig":
        if (!e) {
          k.ablehnen(tr("Erst die Stelle anklicken"));
          continue;
        }
        if (fertig(e)) return;
        continue;
      default:
        k.ablehnen(tr("Diese Eingabe passt hier nicht"));
    }
  }

  // Z-Bereiche der getroffenen Quellen (für „Ganze Höhe“): Körper aus ihrer Weltinfo, Netze aus ihren Punkten
  async function quellenHuellen(e: Ergebnis): Promise<{ min: Vec3; max: Vec3 }[]> {
    const aus: { min: Vec3; max: Vec3 }[] = [];
    for (const x of e.stuecke) {
      if (x.art === "koerper") {
        const w = await welt(x.quelle as Koerper);
        if (!("fehler" in w)) aus.push({ min: w.info.min, max: w.info.max });
      } else {
        const h = await huelleVon(x.quelle);
        if (h) aus.push(h);
      }
    }
    return aus;
  }

  // ── Fragen ──
  function frage1(): Omit<Anforderung, "beantworten"> {
    return { hinweis: hinweisFrage1, punkt: true, felder: [], fertigErlaubt: false, fang: [...FANG_FILTER], info: [{ wert: tr("Löst eine Stelle als eigenes Teil heraus – z. B. um eine Passung zu prüfen") }] };
  }
  function frage2(e: Ergebnis): Omit<Anforderung, "beantworten"> {
    const s = e.stand, box = s.box!;
    const g = box.max.map((v, i) => Math.round((v - box.min[i]) * 100) / 100);
    const feld = (name: string, i: number) => ({ name, einheit: "mm" as const, wert: g[i], leer: g[i] });
    const gruppen: WahlGruppe[] = [{ id: "rand", name: tr("Rand"), taste: "r", ort: "seite", kompakt: true, optionen: randOptionen().map((r) => opt(String(r), `${zahl(r)} mm`, String(s.rand))) }];
    const wahl: (WahlOption & { taste: string })[] = [{ wert: "hoehe", name: tr("Ganze Höhe"), taste: "h", hinweis: tr("Box-Z = Höhe der getroffenen Körper ± 1 mm") }];
    return { hinweis: hinweisFrage2(box), punkt: true, felder: [feld(tr("Breite"), 0), feld(tr("Tiefe"), 1), feld(tr("Höhe"), 2)], fertigErlaubt: true, gruppen, wahl, fang: [...FANG_FILTER], info: infoZeilen(e) };
  }
  function infoZeilen(e: Ergebnis): InfoZeile[] {
    const s = e.stand;
    const z: InfoZeile[] = [{ name: tr("Box"), wert: boxZeile(s.box!, s.rand) }];
    if (e.stuecke.length) z.push({ name: tr("Getroffen"), wert: e.stuecke.map((x) => x.quelle.name).join(", ") });
    for (const x of e.stuecke) {
      z.push({ name: x.quelle.name, wert: `${volumenText(x.volumen)}${x.art === "netz" ? (inGefuehrt() ? tr(" · STL-Teil") : WERKSTATT_TEXTE.netz) : ""}` });
      for (const w of x.warnungen) z.push({ name: tr("Warnung"), wert: w });
    }
    if (e.leer !== null) z.push({ name: tr("Warnung"), wert: tr`${e.leer} – Stelle anklicken oder Maße ändern` });
    for (const w of [...e.paare, ...e.uebersprungen]) z.push({ name: tr("Warnung"), wert: w });
    return z;
  }

  // ── Übernehmen (ein Schritt) ──
  function fertig(e: Ergebnis): boolean {
    if (e.leer !== null) return (k.ablehnen(e.leer), false);
    const z = k.zustand();
    let szene: Szene = z.szene;
    let gruppe = szene.gruppen.find((g) => istAusschnittGruppe(g.name));
    if (!gruppe) {
      gruppe = { id: neueId("g"), name: GRUPPE_NAME, offen: false };
      szene = { ...szene, gruppen: [...szene.gruppen, gruppe] };
    }
    const n = naechsteNummer(szene);
    const ids: string[] = [];
    for (const x of e.stuecke) {
      const name = tr`Ausschnitt ${n} · ${x.quelle.name}`.slice(0, 200);
      const objekt: SzObjekt =
        x.art === "koerper"
          ? { id: neueId(), name, art: "koerper", handle: x.handle, platzierung: x.platzierung, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], gruppe: gruppe.id }
          : netzObjekt(name, x.netz, { platzierung: x.platzierung, gruppe: gruppe.id }); // das Netz liegt in Welt; Haut (netz/haut.ts): Schnittstücke, ohne Haut
      szene = mitObjekt(szene, objekt);
      ids.push(objekt.id);
    }
    k.uebernehmen(tr`Ausschnitt (${ids.length} ${ids.length === 1 ? tr("Teil") : tr("Teile")})`, { szene, auswahl: { objekte: ids, teile: [] } });
    const v = e.stuecke.reduce((a, x) => a + x.volumen, 0);
    meldung.value = { text: tr`Ausschnitt: ${ids.length} ${ids.length === 1 ? tr("Teil") : tr("Teile")} · ${volumenText(v)} – Strg+E exportiert die Auswahl`, art: "info" };
    return true;
  }
}

const opt = (wert: string, name: string, gewaehlt: string): WahlOption => ({ wert, name, ...(wert === gewaehlt && { an: true }) });

// „Ausschnitt n“: eine Nummer je Lauf, alle Stücke eines Laufs teilen sie
const NUMMER_MUSTER = inAllenSprachen("Ausschnitt {0} · {1}").map((v) => new RegExp(`^${v.slice(0, v.indexOf("{0}")).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\d+)`));
function naechsteNummer(s: Szene): number {
  let n = 0;
  for (const o of s.objekte.values()) {
    // in jeder Sprache: ein deutsch gespeichertes Projekt zählt in einer englischen Sitzung weiter und umgekehrt
    for (const muster of NUMMER_MUSTER) {
      const m = muster.exec(o.name);
      if (m) n = Math.max(n, Number(m[1]));
    }
  }
  return n + 1;
}

// ── Ausschnitte entfernen ────────────────────────────────────────────────────────────────────────────────

// Alles in der Gruppe „Ausschnitte“ (auch verschobene Stücke), dazu die Gruppe – ein Schritt
async function entfernen(k: Kontext) {
  const z = k.zustand();
  const gruppen = ausschnittGruppen(z.szene);
  const ids = [...z.szene.objekte.values()].filter((x) => istAusschnitt(x, gruppen)).map((x) => x.id);
  if (!ids.length && !gruppen.size) {
    meldung.value = { text: tr("Keine Ausschnitte in der Szene"), art: "info" };
    return;
  }
  const ohne = ohneObjekte(z.szene, ids);
  const szene: Szene = { ...ohne, gruppen: ohne.gruppen.filter((g) => !gruppen.has(g.id)).map((g) => (g.eltern && gruppen.has(g.eltern) ? { ...g, eltern: undefined } : g)) };
  k.uebernehmen(tr`Ausschnitte entfernen (${ids.length})`, { szene, auswahl: auswahlBereinigen(szene, z.auswahl) });
  meldung.value = { text: tr`${ids.length} Ausschnitt${ids.length === 1 ? "" : "e"} entfernt`, art: "info" };
}

let angemeldet = false;
export function ausschnittAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(BEFEHL, ausschnitt);
  ausfuehrungSetzen(BEFEHL_ENTFERNEN, entfernen);
}
