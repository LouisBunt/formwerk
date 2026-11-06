// Messen (Taste m, F11 B3): nachmessen, ohne etwas zu ändern – Punkt–Punkt wie bisher, dazu an angeklickten Flächen und
// Kanten Ø/Radius (Zylinderfläche, Kreiskante), Kantenlänge, Abstand paralleler Flächen bzw. Kanten und den Winkel
// zwischen zwei Flächen oder zwei Kanten. In einer offenen Skizze misst er Skizzenteile (Linie, Kreis/Bogen, Punkte,
// zwei Linien) wie ein Maß.
//
// - Was ein Klick ist: Punktfang (Ecke, Mitte, Zentrum, Schnitt, Raster, Hilfslinie) = Punkt; ein Treffer auf eine
//   Fläche oder Kante ohne Punktfang = dieses Teil. Per Fern sind Klicks immer Punkte („@x,y,z“), Teile kommen als
//   Auswahl ({teile: [...]}) – der Befehl misst sie sofort.
// - Ergebnis: Meldung (Zahl, bei Punkten mit Δx/Δy/Δz) und Hilfslinie. Danach (nur Oberfläche): **a = als Maß
//   behalten** – ein Körpermaß (Maß-Objekt, werkzeuge/koerpermass.ts) bzw. Skizzenmaß, wo das geht; ein Klick misst
//   neu (nach einem einzelnen Teil: ein zweites Teil misst beide zusammen), Enter/Esc beendet. Per Fern endet der
//   Befehl nach dem ersten Ergebnis.

import { hilfslinien } from "../app/hilfen.ts";
import { type Kontext, meldung, type Punkt } from "../befehle/rahmen.ts";
import type { Info, Vec3 } from "../kern2/protokoll.ts";
import { aktiveSkizze, sperrText } from "../skizze/modus.ts";
import type { SkizzenObjekt } from "../skizze/skizze.ts";
import { skizzenMassBehalten, type SkizzenMessung, skizzenMessung, type Teil as SkizzenTeil, teilAn } from "../skizze/werkzeuge.ts";
import type { SzObjekt, Teilauswahl } from "../szene/szene.ts";
import { type KoerperMass, koerperMass, massName, massObjektNeu, massSchrittName, massText, mm, punktMass, punktZiele } from "./koerpermass.ts";
import { anwenden, laenge, minus, richtungAnwenden } from "./mathe.ts";
import { uebernehmenMitHinweisen } from "./merkmale.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type Wahl =
  | { art: "punkt"; p: Vec3; objekt?: string }
  | { art: "teil"; objekt: string; tag: number }
  | { art: "skizze"; o: SkizzenObjekt; teil: SkizzenTeil };

// Ergebnis einer Messung: Text für Meldung/Hinweis, Hilfslinie, und wie „als Maß behalten“ geht (oder warum nicht)
export interface Messung {
  text: string;
  linie?: [Vec3, Vec3];
  behalten: ((k: Kontext) => string) | string;
  einzeln?: true; // aus einem Teil – ein zweites Teil misst beide zusammen
}

const TEIL_FANG = new Set(["Kante", "Fläche"]);
const zahl = (v: number) => v.toLocaleString("de-DE", { maximumFractionDigits: 3 });

// Klick → Punkt, Körperteil oder Skizzenteil
export function wahlAus(objekte: ReadonlyMap<string, SzObjekt>, skizze: SkizzenObjekt | undefined, q: Punkt, nutzer: boolean): Wahl {
  if (skizze) {
    const t = teilAn(skizze, q);
    if (t) return { art: "skizze", o: skizze, teil: t };
  }
  const objekt = q.quelle?.objekt ?? q.objekt;
  const o = objekt ? objekte.get(objekt) : undefined;
  if (nutzer && o?.art === "koerper" && q.fang && TEIL_FANG.has(q.fang)) {
    const tag = q.quelle?.art === "kante" ? q.quelle.tag : q.tag;
    if (tag !== undefined) return { art: "teil", objekt: o.id, tag };
  }
  return { art: "punkt", p: q.p, ...(o?.art === "koerper" && { objekt: o.id }) };
}

// Text eines Körpermaßes; Ø nennt den Radius mit (und umgekehrt)
export function messText(m: KoerperMass): string {
  const zusatz = m.massArt === "durchmesser" ? ` · Radius ${massText("radius", m.wert / 2)}` : m.massArt === "radius" ? ` · Durchmesser ${massText("durchmesser", m.wert * 2)}` : "";
  return `${massName(m.massArt)} ${massText(m.massArt, m.wert)}${zusatz}`;
}

// Teile zweier Körper: dieselbe Rechnung auf einer Welt-Info aus beiden Teilen (Tags 1 und 2, Platzierung eins)
function weltInfo(teile: { info: Info; platzierung: readonly number[]; tag: number }[]): Info {
  const aus = { flaechen: [] as Info["flaechen"], kanten: [] as Info["kanten"] } as Info;
  teile.forEach(({ info, platzierung, tag }, i) => {
    const m = platzierung as Parameters<typeof anwenden>[0];
    const f = info.flaechen.find((x) => x.tag === tag);
    if (f) aus.flaechen.push({ ...f, tag: i + 1, mitte: anwenden(m, f.mitte), ...(f.ebene && { ebene: { ...f.ebene, ursprung: anwenden(m, f.ebene.ursprung), normale: richtungAnwenden(m, f.ebene.normale) } }), ...(f.achse && { achse: undefined }) } as Info["flaechen"][number]);
    const k = info.kanten.find((x) => x.tag === tag);
    if (k) aus.kanten.push({ ...k, tag: i + 1, a: anwenden(m, k.a), b: anwenden(m, k.b), mitte: anwenden(m, k.mitte), ...(k.kreis && { kreis: undefined }) } as Info["kanten"][number]);
  });
  return aus;
}

const EINS = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// Eine Messung aus einem oder zwei gewählten Teilen; `infoVon` liefert die Kern-Info eines Körpers
export async function messungVon(objekte: ReadonlyMap<string, SzObjekt>, a: Wahl, b: Wahl | null, infoVon: (o: Koerper) => Promise<Info>): Promise<Messung | string> {
  if (a.art === "punkt" || b?.art === "punkt") {
    if (a.art !== "punkt" || !b || b.art !== "punkt") return "Zwei Punkte oder zwei Teile anklicken – nicht mischen";
    const d = minus(b.p, a.p);
    const text = `Abstand ${zahl(laenge(d))} mm  ·  Δx ${zahl(d[0])}  Δy ${zahl(d[1])}  Δz ${zahl(d[2])}`;
    const pa = a.objekt, pb = b.objekt;
    const behalten = pa && pb && laenge(d) > 1e-9
      ? (k: Kontext) => {
          const s = k.zustand().szene;
          const ziele = punktZiele(s, [{ objekt: pa, p: a.p }, { objekt: pb, p: b.p }])!;
          const m = punktMass(a.p, b.p);
          const name = massSchrittName("abstand", m.wert);
          uebernehmenMitHinweisen(k, name, { szene: massObjektNeu(s, m, ziele), auswahl: k.zustand().auswahl }, []);
          return name;
        }
      : "Als Maß nur zwischen zwei Punkten an Körpern (Ecke, Zentrum)";
    return { text, linie: [a.p, b.p], behalten };
  }
  if (a.art === "skizze" || b?.art === "skizze") {
    if (a.art !== "skizze" || (b && (b.art !== "skizze" || b.o.id !== a.o.id))) return "Skizzenteile und Körper nicht mischen – zwei Teile derselben Skizze";
    const m: SkizzenMessung | string = skizzenMessung(a.o, a.teil, b?.art === "skizze" ? b.teil : null);
    if (typeof m === "string") return m;
    const o = a.o;
    const text = `${massName(m.art === "abstandX" || m.art === "abstandY" ? "abstand" : m.art === "versatz" ? "abstand" : m.art)} ${m.art === "winkel" ? `${mm(m.wert)}°` : `${m.art === "durchmesser" ? "Ø " : m.art === "radius" ? "R " : ""}${mm(m.wert)} mm`}`;
    return { text, behalten: o.gesperrt ? sperrText(o) : (k) => skizzenMassBehalten(k, o, m), ...(!b && { einzeln: true as const }) };
  }
  const oa = objekte.get(a.objekt) as Koerper, ob = b ? (objekte.get(b.objekt) as Koerper) : null;
  const ia = await infoVon(oa);
  if (!b || !ob) {
    let m: KoerperMass;
    try {
      m = koerperMass(ia, oa.platzierung, [{ tag: a.tag }]);
    } catch (e) {
      const eben = ia.flaechen.find((f) => f.tag === a.tag)?.typ === "eben";
      return eben ? "Ebene Fläche: eine zweite Fläche oder Kante anklicken (Abstand, Winkel)" : (e as Error).message;
    }
    return { text: messText(m), linie: m.linie, behalten: (k) => teilBehalten(k, oa.id, m, [a.tag]), einzeln: true };
  }
  let m: KoerperMass;
  try {
    m = ob.id === oa.id ? koerperMass(ia, oa.platzierung, [{ tag: a.tag }, { tag: b.tag }]) : koerperMass(weltInfo([{ info: ia, platzierung: oa.platzierung, tag: a.tag }, { info: await infoVon(ob), platzierung: ob.platzierung, tag: b.tag }]), EINS, [{ tag: 1 }, { tag: 2 }]);
  } catch (e) {
    return (e as Error).message;
  }
  return { text: messText(m), linie: m.linie, behalten: ob.id === oa.id ? (k) => teilBehalten(k, oa.id, m, [a.tag, b.tag]) : "Teile zweier Körper – nur gemessen, ein Maß gehört zu einem Körper" };
}

function teilBehalten(k: Kontext, id: string, m: KoerperMass, tags: number[]): string {
  const name = massSchrittName(m.massArt, m.wert);
  const s = k.zustand().szene;
  uebernehmenMitHinweisen(k, name, { szene: massObjektNeu(s, m, tags.map((tag) => ({ objekt: id, tag })), m.massArt === "abstand" ? "b" : undefined), auswahl: k.zustand().auswahl }, []);
  return name;
}

// Vorgewählte Teile (1–2): Flächen/Kanten von Körpern oder Elemente einer Skizze
function vorwahl(k: Kontext): Wahl[] {
  const z = k.zustand();
  const teile = z.auswahl.teile.filter((t: Teilauswahl) => t.art === "flaeche" || t.art === "kante" || t.art === "element");
  if (!teile.length || teile.length > 2) return [];
  const aus: Wahl[] = [];
  for (const t of teile) {
    const o = z.szene.objekte.get(t.objekt);
    if (t.art === "element" && o?.art === "skizze") {
      const e = o.modell.elemente.find((x) => x.n === t.tag);
      if (e) aus.push({ art: "skizze", o, teil: { art: "element", n: e.n, e } });
      else if (o.modell.punkte.some((x) => x.n === t.tag)) aus.push({ art: "skizze", o, teil: { art: "punkt", n: t.tag } });
    } else if (t.art !== "element" && o?.art === "koerper") aus.push({ art: "teil", objekt: o.id, tag: t.tag });
  }
  return aus.length === teile.length ? aus : [];
}

export async function messen(k: Kontext) {
  k.amEnde(() => (hilfslinien.value = []));
  const nutzer = k.quelle === "nutzer";
  const infos = new Map<number, Info>();
  const infoVon = async (o: Koerper) => {
    let i = infos.get(o.handle);
    if (!i) infos.set(o.handle, (i = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal })));
    return i;
  };
  const wahl = (q: Punkt) => wahlAus(k.zustand().szene.objekte, aktiveSkizze(k.zustand().szene), q, nutzer);
  let start: Wahl[] = vorwahl(k);
  let vorgewaehlt = start.length > 0; // vorgewählte Teile werden gemessen, wie sie sind (eins oder zwei)
  for (;;) {
    // erstes Teil bzw. erster Punkt
    let a: Wahl;
    if (start.length) a = start[0];
    else {
      const r = await k.frage({ hinweis: "Punkt (Fang: Ecke, Mitte, Zentrum) oder Fläche/Kante anklicken", punkt: true, felder: [], fertigErlaubt: nutzer });
      if (r.art === "fertig") return;
      if (r.art !== "punkt") continue;
      a = wahl(r.punkt);
    }
    let b: Wahl | null = start[1] ?? null;
    const ganz = vorgewaehlt;
    vorgewaehlt = false;
    start = [];
    let m: Messung | string | null = null;
    if (!b && !ganz) {
      if (a.art !== "punkt") m = await messungVon(k.zustand().szene.objekte, a, null, infoVon);
      if (a.art === "punkt" || typeof m === "string") {
        // zweiter Punkt bzw. zweites Teil (ebene Fläche allein misst nichts)
        if (typeof m === "string") meldung.value = { text: m, art: "info" };
        const p0 = a.art === "punkt" ? a.p : null;
        const r = await k.frage({
          hinweis: a.art === "punkt" ? "Zweiten Punkt anklicken" : a.art === "skizze" ? "Zweites Teil der Skizze anklicken" : "Zweite Fläche oder Kante anklicken",
          punkt: true,
          felder: [],
          fertigErlaubt: false,
          ...(p0 && { basis: p0, beiBewegung: (q: Punkt) => (hilfslinien.value = [[p0, q.p]]) }),
        });
        if (r.art !== "punkt") continue;
        const w = wahl(r.punkt);
        // nur ein gefangener Punkt hängt am Körper (Punktmaß); ein Flächen-/Kantentreffer misst bloß zum Trefferpunkt
        const objekt = w.art === "punkt" ? w.objekt : undefined;
        b = a.art === "punkt" ? { art: "punkt", p: r.punkt.p, ...(objekt && { objekt }) } : w;
        m = null;
      }
    }
    if (m === null) m = await messungVon(k.zustand().szene.objekte, a, b, infoVon);
    if (typeof m === "string") {
      if (!nutzer) throw Object.assign(new Error(m), { code: "ungueltige_eingabe" });
      k.ablehnen(m);
      continue;
    }
    // Ergebnis zeigen; per Fern endet der Befehl hier
    for (;;) {
      meldung.value = { text: m.text, art: "info" };
      hilfslinien.value = m.linie ? [[m.linie[0], m.linie[1]]] : [];
      if (!nutzer) return;
      const behaltbar = typeof m.behalten !== "string";
      const r = await k.frage({
        hinweis: `${m.text} – ${behaltbar ? "a: als Maß behalten · " : ""}${m.einzeln ? "zweites Teil: beide messen · " : ""}Klick: neu messen · Enter: fertig`,
        punkt: true,
        felder: [],
        fertigErlaubt: true,
        wahl: behaltbar ? [{ wert: "behalten", name: "Als Maß behalten", taste: "a" }] : [],
        ...(typeof m.behalten === "string" && { info: [{ name: "Nur gemessen", wert: m.behalten }] }),
      });
      if (r.art === "fertig") return;
      if (r.art === "wahl" && r.wert === "behalten" && typeof m.behalten !== "string") {
        let name: string;
        try {
          name = m.behalten(k);
        } catch (e) {
          k.ablehnen((e as Error).message); // z. B. Skizzenmaß widerspricht – das Ergebnis bleibt stehen
          continue;
        }
        meldung.value = { text: `${name} angelegt`, art: "info" };
        return;
      }
      if (r.art !== "punkt") continue;
      const neu = wahl(r.punkt);
      if (m.einzeln && neu.art !== "punkt" && neu.art === a.art) {
        const zwei = await messungVon(k.zustand().szene.objekte, a, neu, infoVon);
        if (typeof zwei === "string") k.ablehnen(zwei);
        else m = zwei;
        continue;
      }
      start = [neu];
      break;
    }
  }
}
