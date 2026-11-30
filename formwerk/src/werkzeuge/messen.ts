// Messen (Taste m): nachmessen, ohne etwas zu ändern – Punkt–Punkt wie bisher, dazu an angeklickten Flächen und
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

import { signal } from "@preact/signals";
import { hilfslinien } from "../app/hilfen.ts";
import { type Kontext, meldung, type Punkt } from "../befehle/rahmen.ts";
import type { Info, Vec3 } from "../kern2/protokoll.ts";
import { clientAnzeige, fernBelegt, fernSteuert } from "../fern/verteiler.ts";
import { aktiveSkizze, sperrText } from "../skizze/modus.ts";
import type { SkizzenObjekt } from "../skizze/skizze.ts";
import { skizzenMassBehalten, type SkizzenMessung, skizzenMessung, type Teil as SkizzenTeil, teilAn } from "../skizze/werkzeuge.ts";
import type { SzObjekt, Teilauswahl } from "../szene/szene.ts";
import { type KoerperMass, koerperMass, massName, massObjektNeu, massSchrittName, massText, mm, punktMass, punktTeilMass, punktZiele } from "./koerpermass.ts";
import { anwenden, laenge, minus, richtungAnwenden } from "./mathe.ts";
import { uebernehmenMitHinweisen } from "./merkmale.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type Wahl =
  | { art: "punkt"; p: Vec3; objekt?: string; huelle?: string } // huelle: auf einem nur so gezeigten Körper (Text)
  | { art: "teil"; objekt: string; tag: number }
  | { art: "skizze"; o: SkizzenObjekt; teil: SkizzenTeil };

// 1.1: der zuletzt gezeigte Messwert für das Panel „Messen“ (app/ui/MessenPanel.tsx) – bleibt nach dem Befehl stehen,
// bis neu gemessen oder im Panel weggeklickt wird
export interface Messwert {
  text: string;
  quelle: "nutzer" | "fern";
  client?: string; // per Fern: wer gemessen hat, als Anzeigename („Claude“, „Codex“, „Terminal“ …)
}
export const letzterMesswert = signal<Messwert | null>(null);
// Der Fern-Client, der diesen Befehl gerade bedient (Befehlsleiste „ferngesteuert von …“), sonst der, der gerade ändert
const fernClientName = (): string | undefined => {
  const c = fernSteuert.peek()?.client ?? fernBelegt.peek()?.client;
  return c ? clientAnzeige(c) : undefined;
};

// Ergebnis einer Messung: Text für Meldung/Hinweis, Hilfslinie, und wie „als Maß behalten“ geht (oder warum nicht)
export interface Messung {
  text: string;
  linie?: [Vec3, Vec3];
  behalten: ((k: Kontext) => string) | string;
  einzeln?: true; // aus einem Teil – ein zweites Teil misst beide zusammen
}

const TEIL_FANG = new Set([tr("Kante"), tr("Fläche")]);
const zahl = (v: number) => v.toLocaleString(gebiet(), { maximumFractionDigits: 3 });

// Klick → Punkt, Körperteil oder Skizzenteil
export function wahlAus(objekte: ReadonlyMap<string, SzObjekt>, skizze: SkizzenObjekt | undefined, q: Punkt, nutzer: boolean): Wahl {
  if (skizze) {
    const t = teilAn(skizze, q);
    if (t) return { art: "skizze", o: skizze, teil: t };
  }
  const objekt = q.quelle?.objekt ?? q.objekt;
  const o = objekt ? objekte.get(objekt) : undefined;
  // 1.1 Hüllkörper: getroffen ist der gezeigte Quader bzw. die konvexe Hülle, nicht der Körper – ein
  // freier Punkt (kein Maß an einem Punkt neben dem Körper), die Messung sagt es dazu
  if ((o?.art === "koerper" || o?.art === "netz") && o.darstellung) return { art: "punkt", p: q.p, huelle: tr`${o.darstellung === "konvex" ? tr("der konvexen Hülle") : tr("dem Hüllquader")} von „${o.name}“` };
  if (nutzer && o?.art === "koerper" && q.fang && TEIL_FANG.has(q.fang)) {
    const tag = q.quelle?.art === "kante" ? q.quelle.tag : q.tag;
    if (tag !== undefined) return { art: "teil", objekt: o.id, tag };
  }
  return { art: "punkt", p: q.p, ...(o?.art === "koerper" && { objekt: o.id }) };
}

// Text eines Körpermaßes; Ø nennt den Radius mit (und umgekehrt)
export function messText(m: KoerperMass): string {
  const zusatz = m.massArt === "durchmesser" ? tr` · Radius ${massText("radius", m.wert / 2)}` : m.massArt === "radius" ? tr` · Durchmesser ${massText("durchmesser", m.wert * 2)}` : "";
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

// Punkte auf Hüllkörpern: Zusatz zum Messtext und warum kein Maß daraus wird
const huellen = (...ws: (Wahl | null)[]) => [...new Set(ws.flatMap((w) => (w?.art === "punkt" && w.huelle ? [w.huelle] : [])))];
const huellZusatz = (h: string[]) => (h.length ? tr`  ·  Punkt auf ${h.join(" und ")}` : "");
const huellGrund = (h: string[]) => tr`Punkt auf ${h[0]} – ein Maß nur an der echten Form (erst „Normal“ zeigen)`;

// Eine Messung aus einem oder zwei gewählten Teilen; `infoVon` liefert die Kern-Info eines Körpers
export async function messungVon(objekte: ReadonlyMap<string, SzObjekt>, a: Wahl, b: Wahl | null, infoVon: (o: Koerper) => Promise<Info>): Promise<Messung | string> {
  // Anker der Punkte (punktanker.ts): die Infos ihrer Körper, damit ein behaltenes Maß der Form folgt
  const ankerInfos = async (...ps: Wahl[]) => {
    const m = new Map<string, Info>();
    for (const w of ps) if (w.art === "punkt" && w.objekt && !m.has(w.objekt)) m.set(w.objekt, await infoVon(objekte.get(w.objekt) as Koerper));
    return m;
  };
  if (a.art === "punkt" && b?.art === "punkt") {
    const d = minus(b.p, a.p);
    const hu = huellen(a, b);
    const text = tr`Abstand ${zahl(laenge(d))} mm  ·  Δx ${zahl(d[0])}  Δy ${zahl(d[1])}  Δz ${zahl(d[2])}${huellZusatz(hu)}`;
    const pa = a.objekt, pb = b.objekt;
    const infos = await ankerInfos(a, b);
    const behalten = hu.length
      ? huellGrund(hu)
      : pa && pb && laenge(d) > 1e-9
      ? (k: Kontext) => {
          const s = k.zustand().szene;
          const ziele = punktZiele(s, [{ objekt: pa, p: a.p }, { objekt: pb, p: b.p }], infos)!;
          const m = punktMass(a.p, b.p);
          const name = massSchrittName("abstand", m.wert);
          uebernehmenMitHinweisen(k, name, { szene: massObjektNeu(s, m, ziele), auswahl: k.zustand().auswahl }, []);
          return name;
        }
      : tr("Als Maß nur zwischen zwei Punkten an Körpern (Ecke, Zentrum)");
    return { text, linie: [a.p, b.p], behalten };
  }
  // 1.1: Punkt + Fläche (bzw. Kante) – Abstand lotrecht zur Ebene, zur Zylinderwand, zur Geraden
  const pw = a.art === "punkt" ? a : b?.art === "punkt" ? b : null;
  const tw = pw === a ? b : a;
  if (pw && tw?.art === "teil") {
    const o = objekte.get(tw.objekt) as Koerper;
    let m: KoerperMass;
    try {
      m = punktTeilMass(await infoVon(o), o.platzierung, pw.p, tw.tag);
    } catch (e) {
      return (e as Error).message;
    }
    const was = (await infoVon(o)).flaechen.some((f) => f.tag === tw.tag) ? tr("Punkt–Fläche") : "Punkt–Kante";
    const infos = await ankerInfos(pw);
    const po = pw.objekt;
    const hu = huellen(pw);
    const behalten = hu.length
      ? huellGrund(hu)
      : po
      ? (k: Kontext) => {
          const s = k.zustand().szene;
          const ziele = [...punktZiele(s, [{ objekt: po, p: pw.p }], infos)!, { objekt: tw.objekt, tag: tw.tag }];
          const name = massSchrittName("abstand", m.wert);
          uebernehmenMitHinweisen(k, name, { szene: massObjektNeu(s, m, ziele), auswahl: k.zustand().auswahl }, []);
          return name;
        }
      : tr("Als Maß nur, wenn der Punkt an einem Körper hängt (Ecke, Zentrum)");
    return { text: tr`Abstand ${zahl(m.wert)} mm  ·  ${was}${huellZusatz(hu)}`, linie: m.linie, behalten };
  }
  if (a.art === "punkt" || b?.art === "punkt") return tr("Punkt und Skizzenteil nicht mischen – einen Punkt und eine Fläche oder Kante eines Körpers");
  if (a.art === "skizze" || b?.art === "skizze") {
    if (a.art !== "skizze" || (b && (b.art !== "skizze" || b.o.id !== a.o.id))) return tr("Skizzenteile und Körper nicht mischen – zwei Teile derselben Skizze");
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
      return eben ? tr("Ebene Fläche: eine zweite Fläche, eine Kante oder einen Punkt anklicken (Abstand, Winkel)") : (e as Error).message;
    }
    return { text: messText(m), linie: m.linie, behalten: (k) => teilBehalten(k, oa.id, m, [a.tag]), einzeln: true };
  }
  let m: KoerperMass;
  try {
    m = ob.id === oa.id ? koerperMass(ia, oa.platzierung, [{ tag: a.tag }, { tag: b.tag }]) : koerperMass(weltInfo([{ info: ia, platzierung: oa.platzierung, tag: a.tag }, { info: await infoVon(ob), platzierung: ob.platzierung, tag: b.tag }]), EINS, [{ tag: 1 }, { tag: 2 }]);
  } catch (e) {
    return (e as Error).message;
  }
  return { text: messText(m), linie: m.linie, behalten: ob.id === oa.id ? (k) => teilBehalten(k, oa.id, m, [a.tag, b.tag]) : tr("Teile zweier Körper – nur gemessen, ein Maß gehört zu einem Körper") };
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
      const r = await k.frage({ hinweis: tr("Punkt (Fang: Ecke, Mitte, Zentrum) oder Fläche/Kante anklicken"), punkt: true, felder: [], fertigErlaubt: nutzer });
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
          hinweis: a.art === "punkt" ? tr("Zweiten Punkt oder eine Fläche anklicken") : a.art === "skizze" ? tr("Zweites Teil der Skizze anklicken") : tr("Zweite Fläche, Kante oder einen Punkt anklicken"),
          punkt: true,
          felder: [],
          fertigErlaubt: false,
          ...(p0 && { basis: p0, beiBewegung: (q: Punkt) => (hilfslinien.value = [[p0, q.p]]) }),
        });
        if (r.art !== "punkt") continue;
        const w = wahl(r.punkt);
        // nach einem Punkt: ein zweiter Punkt (Abstand mit Δ) oder eine Fläche/Kante eines Körpers (1.1: Abstand
        // Punkt–Fläche). Ein Skizzenteil (Punkt, Linie der offenen Skizze) zählt dort als Punkt an der Klickstelle, wie
        // bis 1.0 – sonst lehnte „nicht mischen“ den Klick ab
        b = a.art === "punkt" && w.art === "skizze" ? { art: "punkt", p: r.punkt.p } : w;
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
      const client = nutzer ? undefined : fernClientName();
      letzterMesswert.value = { text: m.text, quelle: nutzer ? "nutzer" : "fern", ...(client && { client }) };
      hilfslinien.value = m.linie ? [[m.linie[0], m.linie[1]]] : [];
      if (!nutzer) return;
      const behaltbar = typeof m.behalten !== "string";
      const r = await k.frage({
        hinweis: tr`${m.text} – ${behaltbar ? tr("a: als Maß behalten · ") : ""}${m.einzeln ? tr("zweites Teil: beide messen · ") : ""}Klick: neu messen · Enter: fertig`,
        punkt: true,
        felder: [],
        fertigErlaubt: true,
        wahl: behaltbar ? [{ wert: "behalten", name: tr("Als Maß behalten"), taste: "a" }] : [],
        ...(typeof m.behalten === "string" && { info: [{ name: tr("Nur gemessen"), wert: m.behalten }] }),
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
        meldung.value = { text: tr`${name} angelegt`, art: "info" };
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
