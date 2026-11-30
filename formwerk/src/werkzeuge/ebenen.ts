// Konstruktionsebenen – Befehle (Gruppe „Konstruktion“, ohne Taste, über die Suche „ebene“/„plane“):
// - ebene.versetzt  Fläche, Konstruktionsebene oder Bett (Vorauswahl gilt) → Vorschau mit Pfeil → ziehen, tippen oder
//                   einen Punkt anklicken (Versatz bis zu ihm) → Enter. Feld Versatz (mm, Vorgabe 10, negativ erlaubt).
// - ebene.mittig    erste Fläche → zweite Fläche → sofort angelegt (zwei gewählte Flächen: sofort).
// - ebene.winkel    gerade Kante (Vorauswahl gilt) → Bezugsfläche = die ebene Nachbarfläche unter dem Zeiger bzw. die
//                   größte (f: die andere) → um die Kante ziehen (Winkelraster, Umschalt fein 1°, Strg frei) oder tippen
//                   → Enter. Feld Winkel (°, Vorgabe 90).
// Bearbeiten: Parameter {id} (Doppelklick auf die Ebene, Outliner) – Bezug wie gespeichert, Felder vorbelegt, Enter
// ersetzt die Ebene als Schritt „Ebene ändern“; {id, neu: true} („Neu anhängen“) fragt den Bezug neu (nicht die Ebene
// selbst und keine, die ihr folgt – sonst entstünde ein Kreis). Fixieren (Eigenschaften) nimmt den Bezug weg, die Ebene
// bleibt, wo sie gerade ist – danach bewegt sie das Gizmo.
// Jeder Lauf ist EIN Schritt; Esc lässt nichts zurück (Vorschau über Hilfslinien, die amEnde verschwinden).
// Geometrie und Ableiten: szene/ebenen.ts; Anzeige und Quelle: app/ebenen.ts.

import { ebenenAnzeige, ebeneJetzt, netzHolen, quelleFuer, rechteckFuer, seitenPunkt } from "../app/ebenen.ts";
import { hilfslinien, zugAnzeige } from "../app/hilfen.ts";
import { ausserhalbWelt, infoVon, lokaleHuelleFertig } from "../app/infos.ts";
import { type Anforderung, type Kontext, type Punkt, starten, type WahlOption } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import type { Ebene, FlaechenInfo, Info, KantenInfo, Tag, Vec3 } from "../kern2/protokoll.ts";
import { feinAnker1, type WinkelAnker, winkelFortlaufend, winkelRastern } from "../app/ansicht/zugmathe.ts";
import { ebeneAbleiten, type EbenenBezug, type EbenenObjekt, folgendeEbenen } from "../szene/ebenen.ts";
import { mitObjekt, neueId, type Szene, type SzObjekt } from "../szene/szene.ts";
import { einstellungen } from "../zustand/einstellungen.ts";
import { anwenden, einheit, EINS, invers, kreuz, laenge, mal, minus, plus, punkt, richtungAnwenden } from "./mathe.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const MELDUNG = {
  eben: tr("Ebene braucht eine ebene Fläche"),
  gerade: tr("Kante ist nicht gerade"),
  nachbar: tr("Kante hat keine ebene Nachbarfläche"),
  doppelt: tr("zweimal dieselbe Fläche"),
} as const;

export const EBENEN_BEFEHLE = { versetzt: "ebene.versetzt", mittig: "ebene.mittig", winkel: "ebene.winkel" } as const;
// Welcher Befehl eine Ebene mit diesem Bezug bearbeitet
export const befehlFuer = (b: EbenenBezug | undefined): string => (b?.art === "mitte" ? EBENEN_BEFEHLE.mittig : b?.art === "winkel" ? EBENEN_BEFEHLE.winkel : EBENEN_BEFEHLE.versetzt);

const zahl = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 });

function naechsterName(s: Szene, name = tr("Ebene")) {
  const namen = new Set([...s.objekte.values()].map((o) => o.name));
  let n = 1;
  while (namen.has(`${name} ${n}`)) n++;
  return `${name} ${n}`;
}

// Parameter beim Bearbeiten: {id} bzw. {id, neu: true}
function bearbeitet(k: Kontext): { o: EbenenObjekt; neu: boolean } | null {
  const p = k.parameter as { id?: unknown; neu?: unknown } | undefined;
  if (typeof p?.id !== "string") return null;
  const o = k.zustand().szene.objekte.get(p.id);
  if (o?.art !== "ebene") throw fehler(tr`Ebene ${p.id} gibt es nicht`);
  return { o, neu: p.neu === true || !o.bezug };
}

// Vorschau: Rechteck der Ebene und ein Pfeil entlang der Normale (Hilfslinien, verschwinden am Befehlsende)
function vorschauZeigen(k: Kontext) {
  k.amEnde(() => {
    hilfslinien.value = [];
    zugAnzeige.value = null;
  });
  return (s: Szene, e: Ebene, b: EbenenBezug) => {
    const { mitte, groesse } = rechteckFuer(s, e, b, undefined);
    const x = mal(e.xRichtung, groesse / 2), y = mal(kreuz(e.normale, e.xRichtung), groesse / 2);
    const ecke = (a: number, c: number) => plus(plus(mitte, mal(x, a)), mal(y, c));
    const spitze = plus(mitte, mal(e.normale, groesse / 4));
    const fuss = (seite: number) => plus(plus(mitte, mal(e.normale, groesse / 6)), mal(x, seite * 0.08));
    hilfslinien.value = [[ecke(-1, -1), ecke(1, -1), ecke(1, 1), ecke(-1, 1), ecke(-1, -1)], [mitte, spitze], [fuss(-1), spitze, fuss(1)]];
  };
}

// ── Bezüge finden ──────────────────────────────────────────────────────────────────────────────────────────────────
interface FlaechenWahl {
  objekt: Koerper;
  tag: Tag;
  info: FlaechenInfo;
  p: Vec3; // Klickpunkt (bzw. Schwerpunkt) in Welt
}
const rolleVon = (o: Koerper, tag: Tag) => o.erzeuger?.bezugsFlaechen?.find((b) => b.tag === tag)?.rolle;
const zielVon = (o: Koerper, tag: Tag) => {
  const rolle = rolleVon(o, tag);
  return { objekt: o.id, tag, ...(rolle && { rolle }) };
};

async function flaecheVon(k: Kontext, objekt: string | undefined, tag: number | undefined): Promise<{ f: FlaechenWahl } | { grund: string } | null> {
  const o = objekt ? k.zustand().szene.objekte.get(objekt) : undefined;
  if (o?.art !== "koerper" || tag === undefined) return null;
  const info = await infoVon(o.handle);
  k.signal.throwIfAborted();
  const f = info.flaechen.find((x) => x.tag === tag);
  if (!f) return null;
  if (f.typ !== "eben" || !f.ebene) return { grund: MELDUNG.eben };
  return { f: { objekt: o, tag, info: f, p: anwenden(o.platzierung, f.mitte) } };
}

// Eine ebene Fläche (Vorauswahl `teil`, sonst Klick). Punkte ohne Objekt sind das Bett – wenn `bett`, sonst abgelehnt.
// `ausser`: Ebenen, die nicht Bezug sein dürfen – beim Neu-Anhängen die Ebene selbst und alle, die ihr folgen (sonst
// entstünde ein Kreis A → B → A, den weder das Nachführen noch das Speichern auflösen kann)
type Bezugsziel = { art: "flaeche"; f: FlaechenWahl } | { art: "bett"; p: Vec3 } | { art: "ebene"; o: EbenenObjekt };
type BezugOptionen = { bett: boolean; ebene: boolean; ohne?: { objekt: string; tag: Tag }; ausser?: { id: string; folgen: ReadonlySet<string> } };
const kreisGrund = (s: Szene, ausser: NonNullable<BezugOptionen["ausser"]>, ziel: string): string | null =>
  ziel === ausser.id ? tr("Eine Ebene kann nicht sich selbst folgen") : ausser.folgen.has(ziel) ? tr`‚${s.objekte.get(ziel)?.name ?? ziel}‘ folgt dieser Ebene – sie kann nicht ihr Bezug sein` : null;
// Werkstatt, Werkbank und Klassisch behalten ihr Fachwort, „Geführt“ sagt „Hilfsebene“. Der Werkstatt-Text steht hier
// gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = { versatzFrage: tr("Fläche, Konstruktionsebene oder Boden anklicken – die Ebene liegt parallel dazu") } as const;
const versatzFrage = () => (inGefuehrt() ? tr("Fläche, Hilfsebene oder Boden anklicken – die Ebene liegt parallel dazu") : WERKSTATT_TEXTE.versatzFrage);

async function bezugFragen(k: Kontext, hinweis: string, o: BezugOptionen): Promise<Bezugsziel> {
  for (;;) {
    // Fang nur „Fläche“ (und das Raster auf Boden bzw. Konstruktionsebene): eine gefangene Ecke läge auf mehreren
    // Flächen – neben einer Körperecke auf den Boden geklickt, wäre sonst eine Seitenfläche der Bezug
    const a = await k.frage({ hinweis, punkt: true, felder: [], fertigErlaubt: false, fang: o.bett || o.ebene ? [tr("Fläche"), tr("Raster")] : [tr("Fläche")] });
    if (a.art !== "punkt") continue;
    const r = await punktAlsBezug(k, a.punkt, o);
    if ("grund" in r) {
      k.ablehnen(r.grund);
      continue;
    }
    return r;
  }
}
async function punktAlsBezug(k: Kontext, p: Punkt, o: BezugOptionen): Promise<Bezugsziel | { grund: string }> {
  const s = k.zustand().szene;
  const obj = p.objekt ? s.objekte.get(p.objekt) : undefined;
  if (obj?.art === "ebene") {
    const kreis = o.ausser ? kreisGrund(s, o.ausser, obj.id) : null;
    return kreis ? { grund: kreis } : o.ebene ? { art: "ebene", o: obj } : { grund: MELDUNG.eben };
  }
  if (obj?.art === "koerper") {
    // Fang „Fläche“/„Kante“: die Fläche unter dem Zeiger (Punkt.tag); eine Quelle-Fläche geht vor
    const tag = p.quelle?.art === "flaeche" ? p.quelle.tag : p.tag;
    const f = await flaecheVon(k, obj.id, tag);
    if (!f) return { grund: MELDUNG.eben };
    if ("grund" in f) return f;
    if (o.ohne && o.ohne.objekt === obj.id && o.ohne.tag === f.f.tag) return { grund: MELDUNG.doppelt };
    return { art: "flaeche", f: { ...f.f, p: p.p } };
  }
  // Punkt ohne Objekt (Fern „@x,y,z“): die ebene Körperfläche, auf der er liegt (± 0,001 mm) – sonst das Bett
  if (!obj) {
    const f = await flaecheAmPunkt(k, p.p);
    if (f) {
      if (o.ohne && o.ohne.objekt === f.objekt.id && o.ohne.tag === f.tag) return { grund: MELDUNG.doppelt };
      return { art: "flaeche", f };
    }
    if (o.bett) return { art: "bett", p: p.p };
  }
  return { grund: MELDUNG.eben };
}

// Ebene Fläche eines sichtbaren Körpers, auf der p liegt (Abstand ≤ 0,001 mm, gemessen am Kern) – wie die Bohrung
async function flaecheAmPunkt(k: Kontext, p: Vec3): Promise<FlaechenWahl | null> {
  for (const o of k.zustand().szene.objekte.values()) {
    if (o.art !== "koerper" || !o.sichtbar) continue;
    // 1.1: ferne Körper über die gemerkte Hülle aussortieren, ohne volle Info (Baugruppen mit Tausenden Körpern)
    const b = lokaleHuelleFertig(o.handle) ?? (await infoVon(o.handle));
    k.signal.throwIfAborted();
    if (ausserhalbWelt(b, o.platzierung, [p], 1e-3)) continue;
    const info = await infoVon(o.handle);
    k.signal.throwIfAborted();
    const lokal = anwenden(invers(o.platzierung), p);
    for (const f of info.flaechen) {
      if (f.typ !== "eben" || !f.ebene || Math.abs(punkt(minus(lokal, f.ebene.ursprung), einheit(f.ebene.normale))) > 1e-3) continue;
      const d = await k.kern.anfrage("messen", { a: { handle: o.handle, tag: f.tag }, b: { punkt: lokal } }, { signal: k.signal });
      if (d.abstand <= 1e-3) return { objekt: o, tag: f.tag, info: f, p };
    }
  }
  return null;
}

// Vorauswahl: genau eine Fläche (bzw. zwei bei mittig) oder eine Ebene
function vorauswahlFlaechen(k: Kontext): { objekt: string; tag: Tag }[] {
  const t = k.zustand().auswahl.teile.filter((x) => x.art === "flaeche");
  return t.map((x) => ({ objekt: x.objekt, tag: x.tag }));
}
function vorauswahlEbene(k: Kontext): EbenenObjekt | null {
  const z = k.zustand();
  if (z.auswahl.teile.length || z.auswahl.objekte.length !== 1) return null;
  const o = z.szene.objekte.get(z.auswahl.objekte[0]);
  return o?.art === "ebene" ? o : null;
}

// Ebene aus einem Bezug (abgeleitet über dieselbe Quelle wie die Anzeige)
function ableiten(s: Szene, b: EbenenBezug): Ebene {
  const r = ebeneAbleiten(b, quelleFuer(s));
  if (!r) throw fehler(tr("Die Fläche ist noch nicht vermessen – gleich noch einmal"));
  if ("grund" in r) throw fehler(r.grund);
  return r.ebene;
}

function uebernehmenEbene(k: Kontext, alt: EbenenObjekt | null, bezug: EbenenBezug, schritt: string) {
  const z = k.zustand();
  const ebene = ableiten(z.szene, bezug);
  const id = alt?.id ?? neueId("e");
  const basis = alt ? (({ verwaist: _v, bezug: _b, ...rest }) => (void _v, void _b, rest))(alt) : { id, name: naechsterName(z.szene), art: "ebene" as const, platzierung: EINS, sichtbar: true, gesperrt: false };
  const o = { ...basis, ebene, bezug } as SzObjekt;
  k.uebernehmen(schritt, { szene: mitObjekt(z.szene, o), auswahl: { objekte: [id], teile: [] } });
}

// ── ebene.versetzt ─────────────────────────────────────────────────────────────────────────────────────────────────
async function versetzt(k: Kontext) {
  const zeigen = vorschauZeigen(k);
  const ed = bearbeitet(k);
  const s0 = k.zustand().szene;
  const ausser = ed ? { id: ed.o.id, folgen: new Set(folgendeEbenen(s0, ed.o.id)) } : undefined;
  let ziel: Bezugsziel;
  let vorgabe = 10;
  if (ed && !ed.neu && ed.o.bezug && (ed.o.bezug.art === "flaeche" || ed.o.bezug.art === "bett" || ed.o.bezug.art === "ebene")) {
    const b = ed.o.bezug;
    vorgabe = b.versatz ?? 0;
    if (b.art === "bett") ziel = { art: "bett", p: [0, 0, 0] };
    else if (b.art === "ebene") {
      const e = s0.objekte.get(b.ziele[0]?.objekt ?? "");
      if (e?.art !== "ebene") throw fehler(tr("Die Bezugsebene gibt es nicht mehr – neu anhängen"));
      ziel = { art: "ebene", o: e };
    } else {
      const f = await flaecheVon(k, b.ziele[0]?.objekt, b.ziele[0]?.tag);
      if (!f || "grund" in f) throw fehler(f && "grund" in f ? f.grund : tr("Die Bezugsfläche gibt es nicht mehr – neu anhängen"));
      ziel = { art: "flaeche", f: f.f };
    }
  } else {
    const flaechen = ed ? [] : vorauswahlFlaechen(k);
    const ebene = ed ? null : vorauswahlEbene(k);
    const f = flaechen.length === 1 ? await flaecheVon(k, flaechen[0].objekt, flaechen[0].tag) : null;
    if (f && "grund" in f) throw fehler(f.grund);
    if (f) ziel = { art: "flaeche", f: f.f };
    else if (ebene && ebene.id !== ed?.o.id) ziel = { art: "ebene", o: ebene };
    else ziel = await bezugFragen(k, versatzFrage(), { bett: true, ebene: true, ...(ausser && { ausser }) });
  }
  const kreis = ziel.art === "ebene" && ausser ? kreisGrund(s0, ausser, ziel.o.id) : null;
  if (kreis) throw fehler(kreis);
  const bezug = (s: number): EbenenBezug =>
    ziel.art === "bett" ? { art: "bett", ziele: [], versatz: s } : ziel.art === "ebene" ? { art: "ebene", ziele: [{ objekt: ziel.o.id }], versatz: s } : { art: "flaeche", ziele: [zielVon(ziel.f.objekt, ziel.f.tag)], versatz: s };
  // Achse für das Ziehen: durch den Klick bzw. die Mitte, entlang der Normale
  const e0 = ableiten(k.zustand().szene, bezug(0));
  const a0 = ziel.art === "flaeche" ? ziel.f.p : ziel.art === "bett" ? ziel.p : (ebenenAnzeige.peek().get(ziel.o.id)?.mitte ?? e0.ursprung);
  const fuss = plus(a0, mal(e0.normale, punkt(minus(e0.ursprung, a0), e0.normale)));
  let jetzt = vorgabe;
  const vorschau = (v: number) => {
    jetzt = v;
    zeigen(k.zustand().szene, ableiten(k.zustand().szene, bezug(v)), bezug(v));
    zugAnzeige.value = null;
  };
  vorschau(vorgabe);
  const r = await k.frage({
    hinweis: tr("Versatz ziehen, tippen oder einen Punkt anklicken (Versatz bis zu ihm) – Enter übernimmt"),
    punkt: true,
    felder: [{ id: "Versatz", name: tr("Versatz"), einheit: "mm", wert: vorgabe }],
    fertigErlaubt: true,
    achse: { ursprung: fuss, richtung: e0.normale },
    basis: fuss,
    beiBewegung: (p) => vorschau(punkt(minus(p.p, fuss), e0.normale)),
    beiEingabe: (w) => w[0] !== null && Number.isFinite(w[0]) && vorschau(w[0]),
  });
  const v = r.art === "werte" ? r.werte[0] : r.art === "punkt" ? punkt(minus(r.punkt.p, fuss), e0.normale) : jetzt;
  if (!Number.isFinite(v)) throw fehler(tr("Versatz fehlt"));
  const name = ziel.art === "bett" ? tr("Boden") : ziel.art === "ebene" ? `‚${ziel.o.name}‘` : `‚${ziel.f.objekt.name}‘`;
  uebernehmenEbene(k, ed?.o ?? null, bezug(Math.round(v * 1e9) / 1e9 + 0), ed ? (ed.neu ? tr("Ebene neu angehängt") : tr`Ebene ändern (Versatz ${zahl(v)} mm)`) : tr`Ebene versetzt ${zahl(v)} mm zu ${name}`);
}

// ── ebene.mittig ───────────────────────────────────────────────────────────────────────────────────────────────────
async function mittig(k: Kontext) {
  const ed = bearbeitet(k);
  const vor = ed ? [] : vorauswahlFlaechen(k);
  let f1: FlaechenWahl, f2: FlaechenWahl;
  if (vor.length === 2) {
    const a = await flaecheVon(k, vor[0].objekt, vor[0].tag), b = await flaecheVon(k, vor[1].objekt, vor[1].tag);
    for (const x of [a, b]) if (!x || "grund" in x) throw fehler(x && "grund" in x ? x.grund : MELDUNG.eben);
    f1 = (a as { f: FlaechenWahl }).f;
    f2 = (b as { f: FlaechenWahl }).f;
  } else {
    const a = await bezugFragen(k, tr("Erste ebene Fläche anklicken"), { bett: false, ebene: false });
    if (a.art !== "flaeche") throw fehler(MELDUNG.eben);
    f1 = a.f;
    const b = await bezugFragen(k, tr("Zweite ebene Fläche anklicken – die Ebene liegt mittig dazwischen"), { bett: false, ebene: false, ohne: { objekt: f1.objekt.id, tag: f1.tag } });
    if (b.art !== "flaeche") throw fehler(MELDUNG.eben);
    f2 = b.f;
  }
  if (f1.objekt.id === f2.objekt.id && f1.tag === f2.tag) throw fehler(MELDUNG.doppelt);
  uebernehmenEbene(k, ed?.o ?? null, { art: "mitte", ziele: [zielVon(f1.objekt, f1.tag), zielVon(f2.objekt, f2.tag)] }, ed ? tr("Ebene ändern (mittig)") : tr`Ebene mittig zwischen ‚${f1.objekt.name}‘ und ‚${f2.objekt.name}‘`);
}

// ── ebene.winkel ───────────────────────────────────────────────────────────────────────────────────────────────────

// Kandidaten für die ebenen Nachbarflächen einer geraden Kante: ebene Flächen, deren Ebene beide Endpunkte enthält
// (lokal) – ob sie wirklich an der Kante liegen, prüft kanteVon am Netz
export function nachbarFlaechen(info: Pick<Info, "flaechen">, k: Pick<KantenInfo, "a" | "b">): FlaechenInfo[] {
  const tol = 1e-6 * Math.max(1, laenge(k.a), laenge(k.b));
  return info.flaechen.filter((f) => f.typ === "eben" && f.ebene && [k.a, k.b].every((p) => Math.abs(punkt(minus(p, f.ebene!.ursprung), einheit(f.ebene!.normale))) <= tol));
}

interface KantenWahl {
  objekt: Koerper;
  kante: KantenInfo;
  nachbarn: FlaechenInfo[]; // nach Vorrang: unter dem Zeiger, sonst die größte
  innen: ReadonlyMap<Tag, Vec3>; // je Nachbarfläche ein Punkt neben der Kante (lokal) – die Seite, auf der sie liegt
}
async function kanteVon(k: Kontext, objekt: string | undefined, tag: number | undefined, flaecheUnterZeiger?: number): Promise<KantenWahl | { grund: string } | null> {
  const o = objekt ? k.zustand().szene.objekte.get(objekt) : undefined;
  if (o?.art !== "koerper" || tag === undefined) return null;
  const [info, netz] = await Promise.all([infoVon(o.handle), netzHolen(o.handle)]);
  k.signal.throwIfAborted();
  const e = info.kanten.find((x) => x.tag === tag);
  if (!e) return null;
  if (e.typ !== "linie") return { grund: MELDUNG.gerade };
  // Nachbarn liegen AN der Kante (im Netz ein Dreieck mit einer Seite auf ihr) – eine nur koplanare Fläche woanders am
  // Körper (zweiter Schenkel eines U) zählt nicht; ihr Punkt neben der Kante gibt die Seite (wie seite() beim Ableiten)
  const innen = new Map<Tag, Vec3>();
  const n = nachbarFlaechen(info, e)
    .filter((f) => {
      const p = netz ? seitenPunkt(netz, EINS, f.tag, e.a, e.b) : f.mitte;
      if (p) innen.set(f.tag, p);
      return !!p;
    })
    .sort((a, b) => b.flaeche - a.flaeche || a.tag - b.tag);
  if (!n.length) return { grund: MELDUNG.nachbar };
  const i = n.findIndex((f) => f.tag === flaecheUnterZeiger);
  if (i > 0) n.unshift(...n.splice(i, 1));
  return { objekt: o, kante: e, nachbarn: n, innen };
}

async function winkel(k: Kontext) {
  const ed = bearbeitet(k);
  let w: KantenWahl;
  let vorgabe = 90;
  let flaechenTag: Tag | undefined; // gewählte Bezugsfläche
  if (ed && !ed.neu && ed.o.bezug?.art === "winkel") {
    const b = ed.o.bezug;
    const r = await kanteVon(k, b.ziele[0]?.objekt, b.ziele[0]?.tag, b.ziele[1]?.tag);
    if (!r || "grund" in r) throw fehler(r && "grund" in r ? r.grund : tr("Die Kante gibt es nicht mehr – neu anhängen"));
    if (!r.nachbarn.some((f) => f.tag === b.ziele[1]?.tag)) throw fehler(tr("Die Bezugsfläche gibt es nicht mehr – neu anhängen"));
    w = r;
    vorgabe = b.winkel ?? 90;
    flaechenTag = b.ziele[1]?.tag;
  } else {
    const kanten = ed ? [] : k.zustand().auswahl.teile.filter((t) => t.art === "kante");
    const r0 = kanten.length === 1 ? await kanteVon(k, kanten[0].objekt, kanten[0].tag) : null;
    if (r0 && "grund" in r0) throw fehler(r0.grund);
    if (r0) w = r0;
    else
      for (;;) {
        // Fang nur „Kante“ und „Mitte“ (eine Kantenmitte trägt den Tag ihrer Kante) – der Klick mitten auf die Kante trifft
        // sonst ihre Mitte, und die Fläche unter dem Zeiger wäre keine Kante
        const a = await k.frage({ hinweis: tr("Gerade Kante anklicken – die Ebene dreht um sie"), punkt: true, felder: [], fertigErlaubt: false, fang: ["Kante", "Mitte"] }); // sprache: fest
        if (a.art !== "punkt") continue;
        // Die Kante aus dem Fang (Quelle) bzw. unter dem Zeiger (Kanten-Modus, Fern „@x,y,z|objekt|tag“); unter dem Zeiger
        // liegt beim Fang die Fläche, die dann als Bezug vorgeht
        const q = a.punkt.quelle;
        const ausFang = !!q?.objekt && q.tag !== undefined && (q.art === "kante" || (q.art === "punkt" && a.punkt.fang === "Mitte"));
        const r = await kanteVon(k, ausFang ? q!.objekt : a.punkt.objekt, ausFang ? q!.tag : a.punkt.tag, ausFang ? a.punkt.tag : undefined);
        if (!r) {
          k.ablehnen(tr("Keine Kante getroffen – eine gerade Körperkante anklicken"));
          continue;
        }
        if ("grund" in r) {
          k.ablehnen(r.grund);
          continue;
        }
        w = r;
        break;
      }
    flaechenTag = w.nachbarn[0].tag;
  }
  const m = w.objekt.platzierung;
  const a = anwenden(m, w.kante.a), b = anwenden(m, w.kante.b);
  const kr = einheit(minus(b, a));
  const mitteK = mal(plus(a, b), 0.5);
  const bezug = (g: number): EbenenBezug => ({ art: "winkel", ziele: [zielVon(w.objekt, w.kante.tag), zielVon(w.objekt, flaechenTag!)], winkel: g });
  const zeigen = vorschauZeigen(k);
  let jetzt = vorgabe;
  // Drehen um die Kante: Zugebene ⟂ Kante durch ihre Mitte, Winkel aus dem Zeiger (0° = in der Fläche, 90° = entlang n_f)
  let anker: WinkelAnker = { roh: 0, wert: vorgabe };
  let ankerGesetzt = false;
  let letzt: number | null = null;
  let feinVorher = false;
  const raster = einstellungen.peek().winkelRaster;
  const zeigeWinkel = (g: number, zusatz = "") => {
    jetzt = g;
    zeigen(k.zustand().szene, ableiten(k.zustand().szene, bezug(g)), bezug(g));
    zugAnzeige.value = { text: tr`Winkel ${zahl(g)}°${zusatz}`, fein: zusatz.includes("fein"), frei: zusatz.includes("frei"), getippt: false };
  };
  const flaeche = (): { nf: Vec3; t: Vec3 } => {
    const f = w.nachbarn.find((x) => x.tag === flaechenTag)!;
    const nf = einheit(richtungAnwenden(m, f.ebene!.normale));
    let t = einheit(kreuz(nf, kr));
    if (punkt(t, minus(anwenden(m, w.innen.get(f.tag) ?? f.mitte), a)) < 0) t = mal(t, -1); // t zeigt in die Fläche
    return { nf, t };
  };
  const rohWinkel = (p: Vec3): number | null => {
    const { nf, t } = flaeche();
    const d = minus(p, mitteK);
    const x = punkt(d, t), y = punkt(d, nf);
    return Math.hypot(x, y) < 1e-9 ? null : (Math.atan2(y, x) * 180) / Math.PI;
  };
  zeigeWinkel(vorgabe);
  for (;;) {
    const wahl: (WahlOption & { taste: string })[] = w.nachbarn.length > 1 ? [{ wert: "flaeche", name: tr("Andere Fläche"), taste: "f", hinweis: tr("Die andere ebene Nachbarfläche der Kante ist der Bezug (0°)") }] : [];
    const { t } = flaeche();
    const frage: Omit<Anforderung, "beantworten"> = {
      hinweis: tr("Um die Kante ziehen (Umschalt fein, Strg frei) oder Winkel tippen – Enter übernimmt"),
      punkt: true,
      felder: [{ id: "Winkel", name: tr("Winkel"), einheit: "°", wert: vorgabe }],
      fertigErlaubt: true,
      ...(wahl.length && { wahl }),
      zugEbene: { ursprung: mitteK, normale: kr, xRichtung: t },
      fangOhne: [],
      beiBewegung: (p) => {
        const roh = rohWinkel(p.p);
        if (roh === null) return;
        if (p.fang && p.fang !== "Raster") return zeigeWinkel(Math.round(roh * 1e9) / 1e9, ` · ${p.fang}`); // gefangen: genau
        // Zeigerwinkel fortlaufend (über ±180° hinweg). Grob gilt das Raster absolut (0° = die Fläche: 15°, 30°, 45° …),
        // Umschalt fein in 1°-Schritten ab dem sichtbaren Wert ohne Sprung, Strg frei
        const r = winkelFortlaufend(letzt, roh);
        if (!ankerGesetzt || !!p.fein !== feinVorher) {
          anker = p.fein ? feinAnker1(r, ankerGesetzt ? jetzt : Math.round(r)) : { roh: 0, wert: 0 };
          ankerGesetzt = true;
        }
        feinVorher = !!p.fein;
        letzt = r;
        zeigeWinkel(winkelRastern(anker, r, !!p.fein, !!p.frei, raster), `${p.fein ? " · fein" : ""}${p.frei ? " · frei" : ""}`);
      },
      beiEingabe: (x) => x[0] !== null && Number.isFinite(x[0]) && zeigeWinkel(x[0]),
    };
    const r = await k.frage(frage);
    if (r.art === "wahl" && r.wert === "flaeche") {
      const i = w.nachbarn.findIndex((x) => x.tag === flaechenTag);
      flaechenTag = w.nachbarn[(i + 1) % w.nachbarn.length].tag;
      ankerGesetzt = false;
      letzt = null;
      zeigeWinkel(jetzt);
      continue;
    }
    let g = jetzt;
    if (r.art === "werte") g = r.werte[0];
    else if (r.art === "punkt") {
      if (r.punkt.roh || (r.punkt.fang && r.punkt.fang !== "Raster")) frage.beiBewegung!(r.punkt);
      else {
        const roh = rohWinkel(r.punkt.p); // Fern: Punkt im Raum – sein Winkel um die Kante, ungerundet
        if (roh !== null) jetzt = roh;
      }
      g = jetzt;
    }
    if (!Number.isFinite(g)) throw fehler(tr("Winkel fehlt"));
    uebernehmenEbene(k, ed?.o ?? null, bezug(Math.round(g * 1e9) / 1e9 + 0), ed ? (ed.neu ? tr("Ebene neu angehängt") : tr`Ebene ändern (Winkel ${zahl(g)}°)`) : tr`Ebene im Winkel ${zahl(g)}° an ‚${w.objekt.name}‘`);
    return;
  }
}

// ── Fixieren, Bearbeiten, Anmelden ─────────────────────────────────────────────────────────────────────────────────

// Bezug weg, die Ebene bleibt, wo sie gerade ist (samt ihrer Größe) – ein Schritt
export function ebeneFixieren(s: Szene, id: string): Szene {
  const o = s.objekte.get(id);
  if (o?.art !== "ebene" || !o.bezug) return s;
  const a = ebenenAnzeige.peek().get(id);
  const { bezug: _b, verwaist: _v, ...rest } = o;
  void _b;
  void _v;
  return mitObjekt(s, { ...rest, ebene: ebeneJetzt(id) ?? o.ebene, groesse: o.groesse ?? a?.groesse } as SzObjekt);
}

// Doppelklick (Ansicht, Outliner) bzw. „Neu anhängen“: den Befehl der Ebene im Bearbeiten-Modus starten
export function ebeneStarten(o: EbenenObjekt, neu = false) {
  return starten(befehlFuer(o.bezug), { parameter: { id: o.id, ...(neu && { neu: true }) } });
}

let angemeldet = false;
export function ebenenBefehleAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(EBENEN_BEFEHLE.versetzt, versetzt);
  ausfuehrungSetzen(EBENEN_BEFEHLE.mittig, mittig);
  ausfuehrungSetzen(EBENEN_BEFEHLE.winkel, winkel);
}
