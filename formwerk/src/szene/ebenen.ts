// Konstruktionsebenen: Geometrie, Ableiten aus dem Bezug und Nachführen beim Übernehmen – rein, ohne Kern.
//
// Eine Ebene (Objektart „ebene“) hat optional einen Bezug: versetzt zu einer ebenen Körperfläche, zum Bett oder zu einer
// anderen Ebene (art flaeche/bett/ebene, Versatz in mm), mittig zwischen zwei ebenen Flächen (mitte) oder im Winkel an
// einer geraden Kante zu ihrer ebenen Nachbarfläche (winkel, Grad). `ebene` trägt immer die zuletzt abgeleitete Lage
// (Welt) – nach dem Verwaisen (Bezug weg) die eingefrorene. Ohne Bezug ist sie „fixiert“ und wird wie eine Kurve bewegt.
//
// Geometrie (Außennormalen n, Ebenen n·x = d):
// - versetzt: n der Fläche, n·x = d + s; Bett = Welt-XY; Ebene als Bezug: ihr Ursprung + s·n, ihre xRichtung
// - mittig: n ∝ n₁ − n₂, d = (d₁ − d₂)/|n₁ − n₂|; gleichgerichtet parallel (|n₁ − n₂| < 1e-9): n₁, d = (d₁ + d₂)/2
// - Winkel θ: Kantenrichtung k, Flächennormale n_f, t = n_f × k in die Fläche; n(θ) = cos θ · n_f − sin θ · t (die
//   Ebene enthält die Kante; 0° = die Fläche, + klappt die Halbebene der Fläche vom Material weg, 90° ⟂ zur Fläche)
// - Ursprung = Lot des körperlokalen Nullpunkts auf die Ebene (Winkel: auf die Kante), xRichtung = lokales X in die
//   Ebene projiziert, sonst lokales Y (Winkel: die Kantenrichtung) – beides dreht mit der Platzierung, und Skizzen
//   wandern nicht, wenn eine Fläche nur wächst.
//
// Nachführen (ebenenNachfuehren, der Haken in app/zustand.ts uebernehmen neben den Druckhilfe-Regeln; die Tags laufen in
// werkzeuge/merkmale.ts geometrieErsetzen durch ebenenTagsNachfuehren): Körper verschoben/gedreht/skaliert → neue
// Ableitung; neue Geometrie mit Erzeuger-Rolle → die Fläche dieser Rolle; Tag weg, Körper oder Bezugsebene gelöscht,
// Fläche nicht mehr eben → verwaist (eingefroren, Hinweis). Fehlt die Kern-Info eines neuen Handles noch, bleibt die
// Ebene für diesen Schritt stehen; die Anzeige (app/ebenen.ts) leitet nach, gespeichert wird mit dem nächsten Schritt.

import type { Ebene, Matrix4, Tag, Vec3 } from "../kern2/protokoll.ts";
import { anwenden, einheit, kreuz, laenge, mal, minus, plus, punkt, richtungAnwenden } from "../werkzeuge/mathe.ts";
import { mitObjekt, type Szene, type SzObjekt } from "./szene.ts";
import { tr } from "../sprache/sprache.ts";

export type EbenenObjekt = Extract<SzObjekt, { art: "ebene" }>;
export type EbenenBezug = NonNullable<EbenenObjekt["bezug"]>;
export type BezugArt = EbenenBezug["art"];

export const BETT_EBENE: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] };

// Lage eines Körpers für Ursprung und xRichtung: Bild des lokalen Nullpunkts und der lokalen Achsen X, Y (normiert)
export interface KoerperLage {
  nullpunkt: Vec3;
  x: Vec3;
  y: Vec3;
}
export const lageAus = (m: Matrix4): KoerperLage => ({ nullpunkt: anwenden(m, [0, 0, 0]), x: einheit(richtungAnwenden(m, [1, 0, 0])), y: einheit(richtungAnwenden(m, [0, 1, 0])) });

const sauber = (v: Vec3): Vec3 => v.map((x) => (Math.abs(x) < 1e-15 ? 0 : x + 0)) as Vec3;

// Ursprung (Lot von p auf die Ebene durch q mit Normale n) und xRichtung (x in die Ebene, sonst y)
function rahmen(n: Vec3, q: Vec3, lage: KoerperLage): Ebene {
  const ursprung = minus(lage.nullpunkt, mal(n, punkt(minus(lage.nullpunkt, q), n)));
  const inEbene = (r: Vec3) => minus(r, mal(n, punkt(r, n)));
  const x = laenge(inEbene(lage.x)) > 1e-6 ? inEbene(lage.x) : inEbene(lage.y);
  return { ursprung: sauber(ursprung), normale: sauber(n), xRichtung: sauber(einheit(x)) };
}

// Versetzt zu einer Fläche (Welt-Ebene der Fläche, Normale nach außen) um s mm entlang ihrer Normale
export function versetzteEbene(f: Ebene, s: number, lage: KoerperLage): Ebene {
  const n = einheit(f.normale);
  return rahmen(n, plus(f.ursprung, mal(n, s)), lage);
}
export const bettEbene = (s: number): Ebene => ({ ursprung: [0, 0, s + 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] });
export function ebeneZuEbene(e: Ebene, s: number): Ebene {
  const n = einheit(e.normale);
  return { ursprung: sauber(plus(e.ursprung, mal(n, s))), normale: sauber(n), xRichtung: sauber(einheit(e.xRichtung)) };
}

// Mittig zwischen zwei ebenen Flächen (Welt, Außennormalen); Ursprung/xRichtung aus der Lage des ersten Körpers
export function mittlereEbene(f1: Ebene, f2: Ebene, lage: KoerperLage): Ebene {
  const n1 = einheit(f1.normale), n2 = einheit(f2.normale);
  const d1 = punkt(n1, f1.ursprung), d2 = punkt(n2, f2.ursprung);
  const diff = minus(n1, n2);
  const l = laenge(diff);
  if (l < 1e-9) return rahmen(n1, mal(n1, (d1 + d2) / 2), lage); // gleichgerichtet parallel: der Mittelwert
  const n = mal(diff, 1 / l);
  return rahmen(n, mal(n, (d1 - d2) / l), lage);
}

// Im Winkel `grad` an der geraden Kante a–b (Welt) zur Bezugsfläche f (Welt, Normale außen, `mitte` ein Punkt der
// Fläche neben der Kante bzw. ihr Schwerpunkt – er sagt, auf welcher Seite der Kante die Fläche liegt). Ursprung = Lot
// des Nullpunkts auf die Kante, x = Kante.
export function winkelEbene(a: Vec3, b: Vec3, f: { ebene: Ebene; mitte: Vec3 }, grad: number, lage: KoerperLage): Ebene {
  const k = einheit(minus(b, a));
  const nf = einheit(f.ebene.normale);
  let t = einheit(kreuz(nf, k));
  if (punkt(t, minus(f.mitte, a)) < 0) t = mal(t, -1); // t zeigt in die Fläche
  const g = (((grad % 360) + 360) % 360) * (Math.PI / 180);
  // 90°-Vielfache exakt (sonst bliebe 6e-17 statt 0 in der Normale)
  const [s, c] = grad % 90 === 0 ? [[0, 1], [1, 0], [0, -1], [-1, 0]][Math.round(g / (Math.PI / 2)) % 4] : [Math.sin(g), Math.cos(g)];
  const n = einheit(minus(mal(nf, c), mal(t, s)));
  const ursprung = plus(a, mal(k, punkt(minus(lage.nullpunkt, a), k)));
  return { ursprung: sauber(ursprung), normale: sauber(n), xRichtung: sauber(k) };
}

// ── Ableiten ───────────────────────────────────────────────────────────────────────────────────────────────────────

// Was das Ableiten braucht – die Bindung liefert es aus der Kern-Info (je Handle zwischengespeichert) und der Szene
export interface AbleitQuelle {
  // Ebene Fläche eines Körpers in Welt (Normale außen) und ihr Schwerpunkt; "fehlt": Tag nicht im Körper; "uneben":
  // Fläche nicht eben; null: (noch) unbekannt – die Info des Handles fehlt
  flaeche(objekt: string, tag: Tag): { ebene: Ebene; mitte: Vec3 } | "fehlt" | "uneben" | null;
  kante(objekt: string, tag: Tag): { a: Vec3; b: Vec3 } | "fehlt" | "krumm" | null;
  lage(objekt: string): KoerperLage | null; // null: kein Körper
  ebene(objekt: string): Ebene | null; // aktuelle Lage einer Bezugs-Ebene; null: keine Ebene
  // Winkel: ein Punkt der Bezugsfläche dicht an der Kante a–b (Welt) – er sagt, auf welcher Seite der Kante die Fläche
  // liegt, auch bei L- oder U-förmigen Flächen, deren Schwerpunkt jenseits der Kante liegen kann. null: keiner (dann
  // gilt der Schwerpunkt); undefined: noch unbekannt (das Netz fehlt). Fehlt die Methode, gilt der Schwerpunkt.
  seite?(objekt: string, tag: Tag, a: Vec3, b: Vec3): Vec3 | null | undefined;
}
export type Ableitung = { ebene: Ebene } | { grund: string } | null; // null: unbekannt (Info fehlt)

const GRUND = { fehlt: tr("Fläche entfernt"), uneben: tr("Fläche nicht mehr eben"), kanteFehlt: tr("Kante entfernt"), krumm: tr("Kante nicht mehr gerade"), koerper: tr("Körper gelöscht"), ebene: tr("Bezugsebene gelöscht") } as const;

export function ebeneAbleiten(b: EbenenBezug, q: AbleitQuelle): Ableitung {
  const s = b.versatz ?? 0;
  if (b.art === "bett") return { ebene: bettEbene(s) };
  const z0 = b.ziele[0];
  if (!z0) return { grund: tr("Bezug ohne Ziel") };
  if (b.art === "ebene") {
    const e = q.ebene(z0.objekt);
    return e ? { ebene: ebeneZuEbene(e, s) } : { grund: GRUND.ebene };
  }
  const lage = q.lage(z0.objekt);
  if (!lage) return { grund: GRUND.koerper };
  const flaeche = (z: EbenenBezug["ziele"][number]): { ebene: Ebene; mitte: Vec3 } | { grund: string } | null => {
    if (z.tag === undefined) return { grund: GRUND.fehlt };
    if (!q.lage(z.objekt)) return { grund: GRUND.koerper };
    const f = q.flaeche(z.objekt, z.tag);
    return f === "fehlt" ? { grund: GRUND.fehlt } : f === "uneben" ? { grund: GRUND.uneben } : f;
  };
  if (b.art === "flaeche") {
    const f = flaeche(z0);
    return !f ? null : "grund" in f ? f : { ebene: versetzteEbene(f.ebene, s, lage) };
  }
  const z1 = b.ziele[1];
  if (!z1) return { grund: tr("Bezug ohne zweites Ziel") };
  if (b.art === "mitte") {
    const f1 = flaeche(z0), f2 = flaeche(z1);
    if (f1 && "grund" in f1) return f1;
    if (f2 && "grund" in f2) return f2;
    return f1 && f2 ? { ebene: mittlereEbene(f1.ebene, f2.ebene, lage) } : null;
  }
  // Winkel: Kante (Ziel 0), Bezugsfläche (Ziel 1)
  if (z0.tag === undefined) return { grund: GRUND.kanteFehlt };
  const k = q.kante(z0.objekt, z0.tag);
  if (k === "fehlt") return { grund: GRUND.kanteFehlt };
  if (k === "krumm") return { grund: GRUND.krumm };
  const f = flaeche(z1);
  if (f && "grund" in f) return f;
  if (!k || !f) return null;
  const innen = q.seite && z1.tag !== undefined ? q.seite(z1.objekt, z1.tag, k.a, k.b) : null;
  if (innen === undefined) return null;
  return { ebene: winkelEbene(k.a, k.b, innen ? { ebene: f.ebene, mitte: innen } : f, b.winkel ?? 90, lage) };
}

// Gleiche Lage (bitgleich bis auf Rauschen): kein neues Objekt, damit unveränderte Ebenen im Schritt geteilt bleiben
export const gleicheEbene = (a: Ebene, b: Ebene, tol = 1e-12) =>
  [0, 1, 2].every((i) => Math.abs(a.ursprung[i] - b.ursprung[i]) <= tol * Math.max(1, Math.abs(a.ursprung[i])) && Math.abs(a.normale[i] - b.normale[i]) <= tol && Math.abs(a.xRichtung[i] - b.xRichtung[i]) <= tol);

// ── Nachführen (rein) ──────────────────────────────────────────────────────────────────────────────────────────────

export interface NachfuehrHilfe {
  quelle(s: Szene): AbleitQuelle; // Quelle für die neue Szene (Kern-Info, soweit schon da)
  letzte(id: string): Ebene | undefined; // zuletzt abgeleitete Lage (Anzeige) – zum Einfrieren
}

// Ziele einer Ebene als Objekt-Ids (Bett: keine)
export const zielIds = (b: EbenenBezug): string[] => b.ziele.map((z) => z.objekt);

// Bezugsrolle nach einem Erzeuger-Lauf: die Fläche mit dieser Rolle (erste, wenn mehrere)
function rollenTag(o: SzObjekt | undefined, rolle: string): Tag | undefined {
  return o?.art === "koerper" ? o.erzeuger?.bezugsFlaechen?.find((b) => b.rolle === rolle)?.tag : undefined;
}

// Ebenen der neuen Szene nachführen (Haken in uebernehmen). `alt` ist der Stand vor dem Schritt. Ebenen, deren Bezug
// selbst eine Ebene ist, kommen nach ihr dran (Ketten), Kreise kann es nicht geben (nur vorhandene Objekte sind Ziel).
export function ebenenNachfuehren(alt: Szene, neu: Szene, h: NachfuehrHilfe): { szene: Szene; hinweise: string[] } {
  // Skizzen mit Bezug folgen genauso; ihre Elemente bleiben in Ebenenkoordinaten gleich
  const ebenen = [...neu.objekte.values()].filter((o): o is EbenenObjekt => (o.art === "ebene" || o.art === "skizze") && !!o.bezug);
  if (!ebenen.length) return { szene: neu, hinweise: [] };
  let s = neu;
  const hinweise: string[] = [];
  const fertig = new Set<string>();
  const verwaisen = (o: EbenenObjekt, grund: string) => {
    const war = alt.objekte.get(o.id);
    s = mitObjekt(s, { ...o, ebene: h.letzte(o.id) ?? o.ebene, verwaist: true } as SzObjekt);
    if ((war?.art === "ebene" || war?.art === "skizze") && !war.verwaist) hinweise.push(tr`${o.name} verwaist (${grund})`);
  };
  // Der Reihe nach, Ebenen-Bezüge nach ihrem Ziel (höchstens so viele Runden, wie es Ebenen gibt)
  for (let runde = 0; runde <= ebenen.length && fertig.size < ebenen.length; runde++)
    for (const e of ebenen) {
      if (fertig.has(e.id)) continue;
      const o = s.objekte.get(e.id) as EbenenObjekt;
      const b = o.bezug!;
      if (b.art === "ebene" && b.ziele[0] && !fertig.has(b.ziele[0].objekt) && ebenen.some((x) => x.id === b.ziele[0].objekt)) continue;
      fertig.add(e.id);
      if (o.verwaist) {
        // Eben verwaist (geometrieErsetzen: Tag weg): die zuletzt abgeleitete Lage einfrieren
        const war = alt.objekte.get(o.id);
        if ((war?.art === "ebene" || war?.art === "skizze") && !war.verwaist) {
          s = mitObjekt(s, { ...o, ebene: h.letzte(o.id) ?? o.ebene } as SzObjekt);
          hinweise.push(tr`${o.name} verwaist (${GRUND.fehlt})`);
        }
        continue;
      }
      // Ziele gelöscht
      const weg = b.ziele.find((z) => !s.objekte.has(z.objekt));
      if (weg) {
        verwaisen(o, b.art === "ebene" ? GRUND.ebene : GRUND.koerper);
        continue;
      }
      // Neue Geometrie mit Erzeuger-Rolle: die Fläche dieser Rolle
      let bezug = b;
      const ziele = b.ziele.map((z) => {
        if (!z.rolle) return z;
        const vorher = alt.objekte.get(z.objekt), jetzt = s.objekte.get(z.objekt);
        if (vorher === jetzt || jetzt?.art !== "koerper") return z;
        const t = rollenTag(jetzt, z.rolle);
        return t === undefined || t === z.tag ? z : { ...z, tag: t };
      });
      if (ziele.some((z, i) => z !== b.ziele[i])) bezug = { ...b, ziele };
      const r = ebeneAbleiten(bezug, h.quelle(s));
      if (r && "grund" in r) {
        verwaisen({ ...o, bezug } as EbenenObjekt, r.grund);
        continue;
      }
      const ebene = r ? r.ebene : o.ebene;
      if (bezug !== b || !gleicheEbene(ebene, o.ebene)) s = mitObjekt(s, { ...o, bezug, ebene } as SzObjekt);
    }
  return { szene: s, hinweise };
}

// Tags eines geänderten Körpers durch die Historie tragen (geometrieErsetzen): 1:1 bleibt, geteilt → der erste
// Nachfolger (Teile einer ebenen Fläche liegen in derselben Ebene), weg → verwaist. Die Lage friert der Haken in
// uebernehmen ein (er kennt die zuletzt abgeleitete).
export function ebenenTagsNachfuehren(s: Szene, id: string, karte: (tags: Tag[]) => Map<Tag, Tag[]>): { szene: Szene; hinweise: string[] } {
  let szene = s;
  for (const o of s.objekte.values()) {
    if ((o.art !== "ebene" && o.art !== "skizze") || !o.bezug || o.verwaist) continue;
    const tags = o.bezug.ziele.flatMap((z) => (z.objekt === id && z.tag !== undefined ? [z.tag] : []));
    if (!tags.length) continue;
    const k = karte(tags);
    if (tags.some((t) => (k.get(t) ?? [t]).length === 0)) {
      szene = mitObjekt(szene, { ...o, verwaist: true } as SzObjekt);
      continue;
    }
    const ziele = o.bezug.ziele.map((z) => (z.objekt === id && z.tag !== undefined && (k.get(z.tag) ?? [z.tag])[0] !== z.tag ? { ...z, tag: k.get(z.tag)![0] } : z));
    if (ziele.some((z, i) => z !== o.bezug!.ziele[i])) szene = mitObjekt(szene, { ...o, bezug: { ...o.bezug, ziele } } as SzObjekt);
  }
  return { szene, hinweise: [] };
}

// Ebenen, die einem Objekt folgen (direkt oder über eine Kette) – für Löschen-Hinweise und die Eigenschaften
export function folgendeEbenen(s: Szene, id: string): string[] {
  const aus: string[] = [];
  const offen = [id];
  while (offen.length) {
    const x = offen.pop()!;
    for (const o of s.objekte.values())
      if (o.art === "ebene" && o.bezug?.ziele.some((z) => z.objekt === x) && !aus.includes(o.id)) {
        aus.push(o.id);
        offen.push(o.id);
      }
  }
  return aus;
}
