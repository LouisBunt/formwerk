// Wand ziehen (Push/Pull, eben und rund): Flächen entlang ihrer Außennormale versetzen, + = Material dazu,
// die Nachbarflächen wachsen mit (Kern `flaechenVersetzen`). Runde Flächen: eine Bohrung wird mit + kleiner, ein
// Bolzen dicker; Zylinder gehen in beiden Kernen, Kegel/Kugel/Schräges nur im Desktop-Kern (der Kern meldet es).
//
// - Befehl `bearbeiten.versatz` „Wand ziehen“ (Taste O): Flächen vorwählen oder anklicken, Feld Abstand, Vorschau über
//   den Kern, Enter = ein Schritt „Wand verschieben +5 mm“. Erzeuger-Körper werden flach (die Info sagt es vorher).
// - Wandpfeil (Ansicht): ein Zug am Pfeil startet denselben Befehl mit {flaechen, griff, basis, normale, mitte} – der
//   Wert folgt der Maus entlang der Normale (Raster = Fangschritt, Umschalt fein = Raster/10, Strg frei; ein Punktfang
//   setzt den Abstand bis zur Ebene durch den Punkt, bei runden Flächen den Radius bis zu ihm), Loslassen übernimmt.
//   Ein Klick ohne Zug öffnet das Feld. An runden Flächen steht der Pfeil radial an der Zeigerstelle.
// - Runde Flächen: zweites Feld „Ø neu“, die Infozeile zeigt „Bohrung Ø 6 → 5“.
// - Netzkörper (in „Geführt“: STL-Teile) lehnt er ab („erst in Körper umwandeln“), gesperrte Körper übergeht er nicht
//   still: Fehler.
// - Abstand 0 → kein Schritt.

import { batch } from "@preact/signals";
import { blickRichtung, vorschauErsetztListe, vorschauListe, zugAnzeige } from "../app/hilfen.ts";
import type { InfoZeile, Kontext, Punkt } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { Vorschau } from "../befehle/vorschau.ts";
import type { Ebene, Info, KoerperErgebnis, Tag, Vec3 } from "../kern2/protokoll.ts";
import type { SzObjekt, Teilauswahl } from "../szene/szene.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { einstellungen } from "../zustand/einstellungen.ts";
import { anwenden, einheit, kreuz, laenge, mal, minus, plus, punkt, richtungAnwenden } from "./mathe.ts";
import { geometrieErsetzen, uebernehmenMitHinweisen } from "./merkmale.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const VERSATZ_ID = "bearbeiten.versatz";
// Werkstatt, Werkbank und Klassisch behalten ihre Fachwörter, „Geführt“ sagt es in Alltagssprache (befehle/fassung.ts).
// Die Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  flach: (name: string) => tr`macht ‚${name}‘ flach – Maß/Parameter ändern hält es parametrisch`,
  netz: tr("Netzkörper: erst in Körper umwandeln"),
} as const;
// Hinweis der Infozeile: ein Teil mit Maßen wird durch das Verschieben der Wand flach
export const flachHinweis = (name: string) => (inGefuehrt() ? tr`macht ‚${name}‘ flach – mit „Einstellungen des Teils ändern“ bleiben die Maße änderbar` : WERKSTATT_TEXTE.flach(name));
type Koerper = Extract<SzObjekt, { art: "koerper" }>;
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

// ── Reine Helfer (pushpull-test.ts, kantengriff-test.ts) ───────────────────────────────────────────────────────

// Griffwert aus dem Zugweg (mm): Raster `raster`, Umschalt fein (Raster/10), Strg frei – gerundet absolut, nicht 1/10
// der Maus (anders als beim Verschieben: ein Wandpfeil soll 3,7 zeigen, wenn die Maus 3,7 mm weit ist)
export function griffWert(roh: number, o: { raster: number; fein?: boolean; frei?: boolean }): number {
  if (o.frei || !(o.raster > 0)) return roh + 0;
  const s = o.fein ? o.raster / 10 : o.raster;
  return Math.round(Math.round(roh / s) * s * 1e9) / 1e9 + 0;
}

// Abstand einer Wand bis zur Ebene durch einen Fangpunkt (entlang ihrer Normale)
export const abstandBisPunkt = (mitte: Vec3, normale: Vec3, p: Vec3) => punkt(minus(p, mitte), einheit(normale));

const zahl = (v: number) => (v < 0 ? "−" : "+") + Math.abs(Math.round(v * 1000) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 });
export const versatzName = (abstand: number, anzahl = 1) => tr`${anzahl > 1 ? tr("Wände") : tr("Wand")} verschieben ${zahl(abstand)} mm${anzahl > 1 ? ` (${anzahl})` : ""}`;

// Maßname der Normale: Höhe (Z), Breite (X), Tiefe (Y), sonst Dicke
export function massName(n: Vec3): string {
  const a = einheit(n).map(Math.abs);
  return a[2] > 0.999 ? tr("Höhe") : a[0] > 0.999 ? tr("Breite") : a[1] > 0.999 ? tr("Tiefe") : tr("Dicke");
}

// Zylinderfläche in Weltlage: Achse, Radius (Welt-mm), Bohrung (Außennormale zeigt zur Achse)
export interface Rund {
  punkt: Vec3; // auf der Achse
  achse: Vec3; // Einheitsvektor
  radius: number;
  bohrung: boolean;
}
export function rundLage(info: Info, tag: Tag, platzierung: readonly number[]): Rund | null {
  const f = info.flaechen.find((x) => x.tag === tag);
  if (!f || f.typ !== "zylinder" || !f.achse) return null;
  const m = platzierung as Parameters<typeof anwenden>[0];
  const richtung = richtungAnwenden(m, f.achse.richtung);
  const s = laenge(richtung) / (laenge(f.achse.richtung) || 1);
  return { punkt: anwenden(m, f.achse.punkt), achse: einheit(richtung), radius: f.achse.radius * s, bohrung: !!f.achse.bohrung };
}
// Radialer Einheitsvektor von der Achse zu p (liegt p auf der Achse: irgendeiner quer dazu)
export function radial(r: Rund, p: Vec3): Vec3 {
  const d = minus(p, r.punkt);
  const q = minus(d, mal(r.achse, punkt(d, r.achse)));
  if (laenge(q) > 1e-9) return einheit(q);
  return einheit(kreuz(r.achse, Math.abs(r.achse[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
}
// Abstand (+ = Material dazu), der den Radius bis zum Punkt p bringt
export function rundAbstand(r: Rund, p: Vec3): number {
  const d = minus(p, r.punkt);
  const rp = laenge(minus(d, mal(r.achse, punkt(d, r.achse))));
  return r.bohrung ? r.radius - rp : rp - r.radius;
}
// Durchmesser nach dem Versatz bzw. der Versatz zu einem Durchmesser
export const rundDurchmesser = (r: Rund, abstand: number) => 2 * (r.bohrung ? r.radius - abstand : r.radius + abstand);
export const rundAusDurchmesser = (r: Rund, d: number) => (r.bohrung ? r.radius - d / 2 : d / 2 - r.radius);
const mm = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 });
export const rundText = (r: Rund, abstand: number) => `${r.bohrung ? tr("Bohrung") : tr("Bolzen")} Ø ${mm(2 * r.radius)} → ${mm(rundDurchmesser(r, abstand))}`;

// Wandpfeil an einer Fläche (Welt): eben – Fuß im Flächenschwerpunkt, Richtung = Außennormale; Zylinder – Fuß auf der
// Wand an der Zeigerstelle `bei` (Welt; fehlt: quer zur Achse auf halber Höhe), Richtung radial nach außen bzw. bei
// einer Bohrung zur Achse; null bei anderen Flächen
export function wandZiel(info: Info, tag: Tag, platzierung: readonly number[], bei?: Vec3): { punkt: Vec3; richtung: Vec3 } | null {
  const f = info.flaechen.find((x) => x.tag === tag);
  if (!f) return null;
  const m = platzierung as Parameters<typeof anwenden>[0];
  if (f.typ === "zylinder") {
    const r = rundLage(info, tag, platzierung);
    if (!r) return null;
    const mitte = anwenden(m, f.mitte);
    const u = radial(r, bei ?? mitte);
    const hoehe = punkt(minus(bei ?? mitte, r.punkt), r.achse);
    return { punkt: plus(plus(r.punkt, mal(r.achse, hoehe)), mal(u, r.radius)), richtung: r.bohrung ? mal(u, -1) : u };
  }
  if (f.typ !== "eben" || !f.ebene) return null;
  return { punkt: anwenden(m, f.mitte), richtung: einheit(richtungAnwenden(m, f.ebene.normale)) };
}

// ── Befehl ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface VersatzParameter {
  flaechen?: Teilauswahl[]; // fehlt: die gewählten Flächen
  griff?: boolean; // Zug am Wandpfeil: der Wert folgt der Maus, Loslassen übernimmt
  zahl?: boolean; // Klick ohne Zug auf den Pfeil: nur das Feld
  basis?: Vec3; // Punkt auf der Pfeilachse beim Drücken (Welt)
  normale?: Vec3; // Außennormale der ersten Fläche (Welt)
  mitte?: Vec3; // Pfeilfuß auf der ersten Fläche (Welt)
}

// Skalierung einer Platzierung (Länge der ersten Spalte) – der Kern rechnet lokal
const skala = (o: Koerper) => laenge([o.platzierung[0], o.platzierung[1], o.platzierung[2]]) || 1;

interface Lage {
  objekte: { o: Koerper; tags: Tag[] }[];
  normale: Vec3; // Welt, erste Fläche
  mitte: Vec3; // Welt, erste Fläche
  ausdehnung: number; // Ausdehnung des ersten Körpers entlang der Normale (für „Höhe 15“)
  rund: Rund | null; // erste Fläche ein Zylinder: „Bohrung Ø 6 → 5“, Feld „Ø neu“
}

// Flächen → Körper und Tags; Netzkörper und Gesperrtes werden abgelehnt
function flaechenGruppieren(k: Kontext, teile: readonly Teilauswahl[]): { o: Koerper; tags: Tag[] }[] {
  const s = k.zustand().szene;
  const je = new Map<string, Tag[]>();
  for (const t of teile) {
    if (t.art !== "flaeche") continue;
    const o = s.objekte.get(t.objekt);
    if (o?.art === "netz") throw fehler(inGefuehrt() ? tr("STL-Teil: erst in einen Körper umwandeln") : WERKSTATT_TEXTE.netz);
    if (o?.art !== "koerper") continue;
    if (o.gesperrt) throw fehler(tr`‚${o.name}‘ ist gesperrt`);
    je.set(o.id, [...new Set([...(je.get(o.id) ?? []), t.tag])]);
  }
  return [...je].map(([id, tags]) => ({ o: s.objekte.get(id) as Koerper, tags }));
}

async function lageBestimmen(k: Kontext, objekte: { o: Koerper; tags: Tag[] }[], p: VersatzParameter): Promise<Lage> {
  const erste = objekte[0];
  const info: Info = await k.kern.anfrage("info", { handle: erste.o.handle }, { signal: k.signal });
  const f = info.flaechen.find((x) => x.tag === erste.tags[0]);
  if (!f) throw fehler(tr("Die Fläche gibt es nicht mehr"));
  const m = erste.o.platzierung;
  // Ohne Pfeil: eben die Normale, Zylinder radial quer zur Achse, sonst (Kegel, Kugel …) nur für die Anzeige
  const ziel = wandZiel(info, f.tag, m);
  const normale = p.normale ?? ziel?.richtung ?? [0, 0, 1];
  const mitte = p.mitte ?? ziel?.punkt ?? anwenden(m, f.mitte);
  // Ausdehnung entlang der Normale: die acht Ecken der lokalen Hülle in Weltlage
  let lo = Infinity, hi = -Infinity;
  for (let e = 0; e < 8; e++) {
    const q = anwenden(m, [e & 1 ? info.max[0] : info.min[0], e & 2 ? info.max[1] : info.min[1], e & 4 ? info.max[2] : info.min[2]]);
    const d = punkt(q, normale);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  return { objekte, normale, mitte, ausdehnung: hi - lo, rund: rundLage(info, f.tag, m) };
}

// Flächen anklicken (ohne Vorwahl): jede ebene Körperfläche zählt, Enter beendet
async function flaechenAnklicken(k: Kontext): Promise<Teilauswahl[]> {
  const teile: Teilauswahl[] = [];
  for (;;) {
    const r = await k.frage({
      hinweis: teile.length ? tr`${teile.length} Fläche${teile.length === 1 ? "" : "n"} – weitere anklicken, Enter weiter` : tr("Fläche anklicken (Wand ziehen, auch Bohrung oder Bolzen)"),
      punkt: true,
      felder: [],
      fertigErlaubt: teile.length > 0,
    });
    if (r.art === "fertig") return teile;
    if (r.art !== "punkt") continue;
    const { objekt, tag } = r.punkt;
    if (!objekt || tag === undefined) {
      k.ablehnen(tr("Daneben – eine Körperfläche anklicken"));
      continue;
    }
    if (!teile.some((t) => t.objekt === objekt && t.tag === tag)) teile.push({ objekt, art: "flaeche", tag });
  }
}

async function versatz(k: Kontext) {
  const p = (k.parameter ?? {}) as VersatzParameter;
  const z = k.zustand();
  const vorgewaehlt = (p.flaechen ?? z.auswahl.teile).filter((t) => t.art === "flaeche" && z.szene.objekte.has(t.objekt));
  if (!vorgewaehlt.length && z.auswahl.objekte.some((id) => z.szene.objekte.get(id)?.art === "netz")) throw fehler(inGefuehrt() ? tr("STL-Teil: erst in einen Körper umwandeln") : WERKSTATT_TEXTE.netz);
  const teile = vorgewaehlt.length ? vorgewaehlt : await flaechenAnklicken(k);
  const objekte = flaechenGruppieren(k, teile);
  if (!objekte.length) throw fehler(tr("Erst Flächen eines Körpers wählen (Taste 2 = Flächen-Modus)"));
  const lage = await lageBestimmen(k, objekte, p);
  const anzahl = objekte.reduce((s, x) => s + x.tags.length, 0);
  const flachInfo: InfoZeile[] = objekte.filter(({ o }) => o.erzeuger).map(({ o }) => ({ name: tr("Hinweis"), wert: flachHinweis(o.name) }));

  type Ergebnis = { id: string; r: KoerperErgebnis }[];
  const rechnen = async (abstand: number): Promise<Ergebnis> => {
    const aus: Ergebnis = [];
    try {
      for (const { o, tags } of objekte) {
        const r = await k.kern.anfrage("flaechenVersetzen", { koerper: o.handle, flaechen: tags, abstand: abstand / skala(o) }, { signal: k.signal });
        k.belegen(r.koerper);
        aus.push({ id: o.id, r });
      }
    } catch (e) {
      for (const x of aus) k.freigeben(x.r.koerper);
      throw e;
    }
    return aus;
  };
  const v = new Vorschau<number, Ergebnis>(rechnen, (e) => e.forEach((x) => k.freigeben(x.r.koerper)));
  let vorschauFehler: string | null = null;
  // Nach dem Bestätigen wird das Ergebnis das neue Teil: was dann noch aus dem Kern kommt, wird nicht mehr als Vorschau
  // gezeigt – ihr Netz sähe niemand, und das Netz des neuen Teils wartete im Kern dahinter.
  let uebernimmt = false;
  v.onAenderung = (s) => {
    if (uebernimmt) return;
    vorschauFehler = s.fehler ? s.fehler.message : null;
    const lage0 = k.zustand().szene;
    batch(() => {
      vorschauListe.value = (s.ergebnis ?? []).map((x) => ({ handle: x.r.koerper, matrix: (lage0.objekte.get(x.id) as Koerper | undefined)?.platzierung ?? null }));
      vorschauErsetztListe.value = s.ergebnis ? s.ergebnis.map((x) => x.id) : [];
    });
  };
  k.amEnde(() => {
    v.verwerfen();
    batch(() => {
      vorschauListe.value = [];
      vorschauErsetztListe.value = [];
      zugAnzeige.value = null;
    });
  });
  let wert = 0;
  const setzen = (a: number) => {
    wert = a;
    if (Math.abs(a) > 1e-9) v.setze(a);
    else {
      v.verwerfen();
      batch(() => {
        vorschauListe.value = [];
        vorschauErsetztListe.value = [];
      });
    }
  };
  const rund = lage.rund;
  const masz = (a: number) => (rund ? rundText(rund, a) : `${massName(lage.normale)} ${(Math.round((lage.ausdehnung + a) * 1000) / 1000).toLocaleString(gebiet())}`);
  const anzeige = (a: number, o: { fein?: boolean; frei?: boolean; fang?: string | null } = {}) =>
    (zugAnzeige.value = { text: tr`Wand ${zahl(a)} mm · ${masz(a)}${o.fang ? `  · ${o.fang}` : ""}`, fein: !!o.fein, frei: !!o.frei, getippt: false });
  const info = (): InfoZeile[] => [
    { name: tr("Flächen"), wert: String(anzahl) },
    ...(rund ? [{ name: rund.bohrung ? tr("Bohrung") : tr("Bolzen"), wert: rundText(rund, wert).replace(/^\S+ /, "") }] : []),
    ...flachInfo,
    ...(vorschauFehler ? [{ name: tr("Geht nicht"), wert: vorschauFehler }] : []),
  ];
  // Ø, wie das Feld ihn zeigt (gerundet) – auch für die Erkennung, ob „Ø neu“ geändert wurde
  const dAnzeige = (a: number) => (rund ? Math.round(rundDurchmesser(rund, a) * 1e6) / 1e6 : 0);
  // Felder: Abstand, bei Zylindern dazu „Ø neu“ (beide zeigen den aktuellen Stand – Gleichheitsregel)
  const felder = (a: number) => [
    { id: "Abstand", name: tr("Abstand"), einheit: "mm" as const, leer: 0, ...(a !== 0 && { wert: a }) },
    ...(rund ? [{ name: "Ø neu", id: "durchmesser", einheit: "mm" as const, wert: dAnzeige(a), min: 0 }] : []),
  ];
  // Getippte Werte → Abstand: ein geändertes „Ø neu“ geht vor
  const ausWerten = (w: readonly (number | null | undefined)[], a0: number): number | null => {
    const d = w[1];
    if (rund && d !== null && d !== undefined && Math.abs(d - dAnzeige(a0)) > 1e-9) return rundAusDurchmesser(rund, d);
    return w[0] ?? null;
  };

  // Wandpfeil: der Wert folgt der Maus, Loslassen übernimmt
  if (p.griff && !p.zahl && p.basis && k.quelle === "nutzer") {
    const n = lage.normale;
    const basis = p.basis;
    // Zugebene: enthält die Achse und steht so frontal zur Kamera wie möglich
    const blick = blickRichtung() ?? [0, 1, -1];
    let quer = kreuz(n, blick);
    if (laenge(quer) < 1e-6) quer = kreuz(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
    const ebene: Ebene = { ursprung: basis, normale: einheit(kreuz(quer, n)), xRichtung: einheit(n) };
    const raster = einstellungen.peek().raster;
    const ausPunkt = (q: Punkt): number | null => {
      if (q.fang && q.fang !== "Raster") return rund ? rundAbstand(rund, q.p) : abstandBisPunkt(lage.mitte, n, q.p); // Punktfang: bis zur Ebene durch ihn bzw. Radius bis zu ihm
      if (!q.roh) return null;
      return griffWert(punkt(minus(q.roh, basis), n), { raster, fein: q.fein, frei: q.frei });
    };
    anzeige(0);
    for (;;) {
      const r = await k.frage({
        hinweis: tr("Wand ziehen – Zahl tippen · Umschalt fein · Strg frei · Esc bricht ab"),
        punkt: true,
        felder: felder(0),
        fertigErlaubt: true,
        zug: true,
        zugEbene: ebene,
        achse: { ursprung: basis, richtung: n },
        fangOhne: objekte.map(({ o }) => o.id),
        info: info(),
        beiBewegung: (q) => {
          const a = ausPunkt(q);
          if (a === null) return;
          setzen(a);
          anzeige(a, { fein: q.fein, frei: q.frei, fang: q.fang && q.fang !== "Raster" ? (q.fangText ?? q.fang) : null });
        },
        beiEingabe: (w) => {
          const a = ausWerten(w, 0);
          if (a === null) return;
          setzen(a);
          zugAnzeige.value = { text: tr`Wand ${zahl(a)} mm${rund ? ` · ${rundText(rund, a)}` : ""}`, fein: false, frei: false, getippt: true };
        },
      });
      if (r.art === "werte") return uebernehmenMit(ausWerten(r.werte, 0) ?? 0);
      if (r.art === "feld" && r.feld === "durchmesser" && typeof r.wert === "number") return uebernehmenMit(rundAusDurchmesser(rund!, r.wert));
      if (r.art === "fertig") return uebernehmenMit(wert);
      if (r.art === "punkt") {
        const a = ausPunkt(r.punkt);
        return uebernehmenMit(a ?? wert);
      }
    }
  }

  // Feld: Abstand (bzw. Ø neu) tippen, Vorschau, Enter; „Ø neu=5“ (Feld-Antwort) setzt den Abstand und fragt neu
  for (;;) {
    const a0 = wert;
    const r = await k.frage({
      hinweis: tr`${rund ? tr("Abstand oder Ø tippen") : tr("Abstand tippen")} (+ = Material dazu${rund?.bohrung ? tr(", Bohrung kleiner") : ""}) – ${anzahl} Fläche${anzahl === 1 ? "" : "n"}`,
      punkt: false,
      felder: felder(a0),
      fertigErlaubt: true,
      info: info(),
      beiEingabe: (w) => {
        const a = ausWerten(w, a0);
        if (a !== null) setzen(a);
      },
    });
    if (r.art === "werte") return uebernehmenMit(ausWerten(r.werte, a0) ?? 0);
    if (r.art === "fertig") return uebernehmenMit(wert);
    if (r.art === "feld" && r.feld === "durchmesser" && typeof r.wert === "number" && rund) setzen(rundAusDurchmesser(rund, r.wert));
    else if (r.art === "feld" && r.feld === "Abstand" && typeof r.wert === "number") setzen(r.wert);
  }

  async function uebernehmenMit(abstand: number) {
    if (!Number.isFinite(abstand) || Math.abs(abstand) < 1e-9) return; // Abstand 0: kein Schritt
    uebernimmt = true;
    await v.untaetig();
    const fertig = v.passtZu(abstand) ? v.uebernehmen()! : await rechnen(abstand);
    let s = k.zustand().szene;
    const hinweise: string[] = [];
    for (const { id, r } of fertig) {
      const neu = geometrieErsetzen(s, id, { handle: r.koerper, historien: [r.historie] });
      s = neu.szene;
      hinweise.push(...neu.hinweise);
    }
    uebernehmenMitHinweisen(k, versatzName(abstand, anzahl), { szene: s, auswahl: k.zustand().auswahl }, hinweise);
  }
}

let angemeldet = false;
export function pushpullAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(VERSATZ_ID, versatz);
}
