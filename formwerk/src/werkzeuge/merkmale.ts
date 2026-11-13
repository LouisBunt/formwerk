// Merkmale und flach() (G12; Plan „Ideen 1–10“ §2.1 G12, §2.2 „Regel Erzeuger + Merkmale“, §1.3 Nr. 14; bohrung.md §7;
// Paket W2-1).
//
// flach(): Jede echte Geometrieänderung durch eine Direktbearbeitung – Boolean (Ziel), Hochziehen mit Auto-Boolean,
// Rundung, Fase, Bohrung, Einbacken – macht den Körper flach: `erzeuger`, `merkmale` und `basis` fallen weg (ein
// späteres Nachrechnen aus basis würde die Änderung sonst still verschlucken). Flächenfarben und Maße folgen ihren Tags
// über die Historien der Operationen (tagsNachfuehren). Verschieben, Drehen und Skalieren ändern nur die Platzierung
// und flachen nicht.
//
// Merkmale: nachrechenbare Direktänderungen (Inlay-Tasche F8, später „Bohrung bearbeiten“) mit der Invariante
//   handle ≡ basis − ⋃ Werkzeuge(aller nicht verwaisten Merkmale).
// Je Art liefert eine angemeldete MerkmalArt die Werkzeuge (G5-Daten, körperlokal) zu den Orten eines Merkmals. Auf
// Erzeuger-Körpern trägt ein Ort einen Bezugs-Anker {bezug, u, v, richtung, x} relativ zu einer Bezugsfläche des
// Erzeugers (TeilErgebnis.bezuege: Rolle, Tag, Rahmen mit n = u × v nach außen). merkmaleNachrechnen wertet jeden Anker
// im NEUEN Rahmen aus: die Bezugsrolle muss da sein, ihre Fläche eben mit der Rahmen-Normale (≤ 1e-6) und der Punkt
// (u, v) auf ihr liegen (Abstand ≤ 1e-6 – „der Strahl trifft eine Fläche dieser Rolle“). Sonst wird das Merkmal
// verwaist: deaktiviert erhalten – nicht abgezogen, seine Daten bleiben, die Eigenschaften (R2) bieten „neu platzieren
// oder löschen“; es bleibt ein Schritt, Undo stellt her. Alle aktiven Merkmale gehen in EINEN Boolean (reine Abzüge mit
// festen Werkzeugen sind vertauschbar). Merkmale auf flachen Körpern behalten ihre körperlokalen Orte.
//
// Einbau in den Generator-Ablauf: merkmaleUebernehmen umschließt uebernahmeBauen (erzeuger/ablauf.ts, Patch-Zeile des
// Integrators) – erst die Merkmale auf das neue Erzeuger-Ergebnis, dann wie bisher übernehmen, dann basis und Merkmale
// nachsetzen und ihre Partner nachführen (MerkmalArt.nachfuehren: Inlay-Einleger). merkmaleSperre ersetzt die
// Pauschalsperre in erzeuger/registry.ts bearbeitbar.
// Still verschwinden darf ein Merkmal beim Nachrechnen nie: passt es nach der Art-Regel nicht mehr (MerkmalArt.pruefen)
// oder trifft sein Werkzeug den neuen Körper gar nicht (keine Werkzeugfläche im Ergebnis – etwa ein körperlokaler Ort
// ohne Anker neben dem neu angeordneten Teil), wird es verwaist.

import { rollenLesen, rollenNachfuehren } from "../szene/rollen.ts";
import { type Kontext, meldung } from "../befehle/rahmen.ts";
import type { Merkmal } from "../daten/schema.ts";
import type { BauErgebnis, Bezug, TeilErgebnis } from "../erzeuger/typen.ts";
import type { Handle, Info, KernV2, Matrix4, Tag, TagHistorie, Vec3 } from "../kern2/protokoll.ts";
import { ebenenTagsNachfuehren } from "../szene/ebenen.ts";
import { mitObjekt, ohneObjekte, type Szene, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { anwenden, einheit, invers, kreuz, laenge, mal, matMal, minus, plus, punkt, richtungAnwenden } from "./mathe.ts";
import { ankerNachfuehren, ankerPunkt, infoJetzt } from "./punktanker.ts";
import { sicherFreigeben, type TeilCache, type Werkzeug, Werkzeugbau, werkzeugBauen, werkzeugbauFuer } from "./werkzeugbau.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type Historie = TagHistorie | null | undefined;
type Ort = Merkmal["orte"][number];
type Anker = NonNullable<Ort["anker"]>;

// ── Tags nachführen (rein) ─────────────────────────────────────────────────────────────────────────────────

// Tags durch eine Folge von Operationen tragen (z. B. einbacken, dann boolean): alter Tag → Tags im Ergebnis. Nennt eine
// Historie einen Tag nicht, bleibt er (unverändert); [] heißt gelöscht, mehrere: geteilt.
export function tagsNachfuehren(tags: Iterable<Tag>, ...historien: Historie[]): Map<Tag, Tag[]> {
  const karten = historien.filter((h): h is TagHistorie => !!h).map((h) => new Map(h.abbildung));
  const aus = new Map<Tag, Tag[]>();
  for (const t of tags) {
    let jetzt = [t];
    for (const k of karten) jetzt = [...new Set(jetzt.flatMap((x) => k.get(x) ?? [x]))];
    aus.set(t, jetzt);
  }
  return aus;
}

// Flächenfarben nachführen: geteilte Flächen erben die Farbe, gelöschte fallen weg
export function farbenNachfuehren(farben: readonly (readonly [Tag, string])[], ...historien: Historie[]): [Tag, string][] {
  if (!farben.length) return [];
  const karte = tagsNachfuehren(
    farben.map(([t]) => t),
    ...historien,
  );
  const aus = new Map<Tag, string>();
  for (const [tag, farbe] of farben) for (const neu of karte.get(tag) ?? []) aus.set(neu, farbe);
  return [...aus];
}

// ── flach (rein) ───────────────────────────────────────────────────────────────────────────────────────────

export interface NeueGeometrie {
  handle: Handle;
  historien?: readonly Historie[]; // alt → neu, in Reihenfolge der Operationen
  platzierung?: Matrix4; // neue Platzierung (EINS nach einem Boolean in Weltlage); fehlt: bleibt
}

const gleich = (a: Matrix4, b: Matrix4) => a.every((v, i) => Math.abs(v - b[i]) <= 1e-12 * Math.max(1, Math.abs(v)));

// Neue Geometrie aus einer Direktbearbeitung: Erzeuger, Merkmale und basis fallen weg, Flächenfarben folgen den Tags.
// Ändert sich die Platzierung (Boolean in Weltlage), werden die körperlokalen Druckdaten (druckOben, Einlagen) in die
// neue Lage umgerechnet – sonst zeigten sie nach dem Einbacken in die falsche Richtung.
export function flach(o: Koerper, neu: NeueGeometrie): Koerper {
  const { erzeuger: _e, merkmale: _m, basisHandle: _b, ...rest } = o;
  void _e;
  void _m;
  void _b;
  const r = rollenNachfuehren(rollenLesen(o), neu.historien ?? []);
  const x = alsBearbeitet(o, { ...rest, rollen: r.rollen, rollenVerloren: [...new Set([...(o.rollenVerloren ?? []), ...r.verloren])], handle: neu.handle, flaechenFarben: farbenNachfuehren(o.flaechenFarben, ...(neu.historien ?? [])) });
  return neu.platzierung && !gleich(neu.platzierung, o.platzierung) ? lageUmrechnen(x, matMal(invers(neu.platzierung), o.platzierung), neu.platzierung) : x;
}

// 1.1: Ein importierter Körper mit neuer Geometrie ist ein eigenes Teil (herkunft.bearbeitet; die Ansicht zeigt ihn dann
// in voller Feinheit). Gilt für jede Änderung des Handles – flach() wie Merkmale (Inlay-Tasche, Merkmal versetzen),
// die an flach() vorbei schreiben.
export function alsBearbeitet(alt: Koerper, neu: Koerper): Koerper {
  return alt.herkunft && !alt.herkunft.bearbeitet && neu.handle !== alt.handle ? { ...neu, herkunft: { ...alt.herkunft, bearbeitet: true } } : neu;
}

// Körperlokale Druckdaten mit m (alte → neue lokale Koordinaten) umrechnen
function lageUmrechnen(o: Koerper, m: Matrix4, platzierung: Matrix4): Koerper {
  const richtung = (d: Vec3) => einheit(richtungAnwenden(m, d));
  const x: Koerper = { ...o, platzierung, ...(o.druckOben && { druckOben: richtung(o.druckOben) }) };
  if (o.einlagen?.length)
    x.einlagen = o.einlagen.map((e) => {
      const a = richtungAnwenden(m, e.achse);
      const s = laenge(a); // Maßstab längs der Achse (ähnlich: überall gleich)
      return {
        ...e,
        mitte: anwenden(m, e.mitte),
        achse: einheit(a),
        unten: e.unten * s,
        oben: e.oben * s,
        ...(e.radius !== undefined && { radius: e.radius * s }),
        ...(e.druckOben && { druckOben: richtung(e.druckOben) }),
      };
    });
  return x;
}

// Maße auf den Tags eines Objekts nachführen (eindeutig abgebildet → neuer Tag; gelöscht oder geteilt → das Maß fällt
// weg, sonst ließe sich das Projekt nicht speichern). Punkte mit Anker (1.1, punktanker.ts): erst die letzte Lage aus der
// alten Form (`altHandle`, sofern die Info schon geholt ist), dann die Anker-Kanten über die Historien; bleibt keine
// (oder ist die Ecke weg gerundet, ankerNachfuehren), ist der Bezug verloren – das Maß bleibt an der letzten Lage stehen
// und sagt es. `umrechnen` (alte → neue körperlokale
// Koordinaten, wenn ein Boolean in Weltlage die Platzierung ändert) trägt die gespeicherten Punkte in die neue Lage.
export function masseNachfuehren(s: Szene, id: string, historien: readonly Historie[], altHandle?: Handle, umrechnen?: Matrix4): { szene: Szene; hinweise: string[] } {
  let szene = s;
  const weg: string[] = [];
  const verloren: string[] = [];
  const altInfo = altHandle !== undefined ? infoJetzt(altHandle) : undefined;
  const neuLage = (p: Vec3): Vec3 => (umrechnen ? anwenden(umrechnen, p) : p);
  for (const m of s.objekte.values()) {
    if (m.art !== "mass") continue;
    const tags = m.ziele.flatMap((z) => (z.objekt === id && z.tag !== undefined ? [z.tag] : []));
    const punkte = m.ziele.some((z) => z.objekt === id && z.punkt && (z.anker || umrechnen));
    if (!tags.length && !punkte) continue;
    const karte = tagsNachfuehren(tags, ...historien);
    if (tags.some((t) => karte.get(t)?.length !== 1)) {
      weg.push(m.id);
      continue;
    }
    let bezugWeg = false;
    const ziele = m.ziele.map((z) => {
      if (z.objekt !== id) return z;
      if (z.tag !== undefined) return karte.get(z.tag)![0] !== z.tag ? { ...z, tag: karte.get(z.tag)![0] } : z;
      if (!z.punkt) return z;
      if (!z.anker) return umrechnen ? { ...z, punkt: neuLage(z.punkt) } : z;
      const jetzt = altInfo && ankerPunkt(altInfo, z.anker, z.punkt);
      const punkt = neuLage(jetzt && laenge(minus(jetzt, z.punkt)) > 1e-12 ? jetzt : z.punkt);
      const neu = ankerNachfuehren(z.anker, tagsNachfuehren(z.anker.kanten, ...historien));
      if (neu && neu.kanten.join() === z.anker.kanten.join() && laenge(minus(punkt, z.punkt)) <= 1e-12) return z;
      if (neu) return { ...z, punkt, anker: neu };
      bezugWeg = true;
      const { anker: _a, ...rest } = z;
      void _a;
      return { ...rest, punkt, verloren: true as const };
    });
    if (bezugWeg) verloren.push(m.name);
    if (ziele.some((z, i) => z !== m.ziele[i])) szene = mitObjekt(szene, { ...m, ziele });
  }
  if (weg.length) szene = ohneObjekte(szene, weg);
  const hinweise = weg.length ? [`${weg.length === 1 ? "Ein Maß" : `${weg.length} Maße`} auf geänderten Flächen entfernt`] : [];
  if (verloren.length) hinweise.push(`${verloren.map((n) => `„${n}“`).join(", ")}: Bezugspunkt verloren – das Maß bleibt an der letzten Stelle`);
  return { szene, hinweise };
}

// Direktbearbeitung eines Körpers in die Szene übernehmen: flach, dazu Maße und Konstruktionsebenen (F11 A2) auf seinen
// Tags nachführen – eine Ebene, deren Fläche wegfällt, verwaist (die Lage friert der Haken in uebernehmen ein)
export function geometrieErsetzen(s: Szene, id: string, neu: NeueGeometrie): { szene: Szene; hinweise: string[] } {
  const o = s.objekte.get(id);
  if (o?.art !== "koerper") throw new Error(`Objekt ${id} ist kein Körper`);
  // Boolean in Weltlage (neue Platzierung): gespeicherte Punkte der Maße von der alten in die neue körperlokale Lage
  const umrechnen = neu.platzierung && !gleich(neu.platzierung, o.platzierung) ? matMal(invers(neu.platzierung), o.platzierung) : undefined;
  const m = masseNachfuehren(mitObjekt(s, flach(o, neu)), id, neu.historien ?? [], o.handle, umrechnen);
  const e = ebenenTagsNachfuehren(m.szene, id, (tags) => tagsNachfuehren(tags, ...(neu.historien ?? [])));
  return { szene: e.szene, hinweise: [...m.hinweise, ...e.hinweise] };
}

// Übernehmen und Hinweise melden – zusammen mit denen, die uebernehmen eben selbst gesetzt hat (Druckhilfe-Regeln)
export function uebernehmenMitHinweisen(k: Pick<Kontext, "uebernehmen">, name: string, neu: Zustand, hinweise: readonly string[]): void {
  const vorher = meldung.peek();
  k.uebernehmen(name, neu);
  const regeln = meldung.peek() !== vorher ? meldung.peek() : null;
  const alle = [...hinweise, ...(regeln ? [regeln.text] : [])];
  if (alle.length) meldung.value = { text: alle.join(" · "), art: "info" };
}

// ── Merkmal-Arten ──────────────────────────────────────────────────────────────────────────────────────────

// Ort eines Merkmals in körperlokalen Koordinaten (aus dem Anker im aktuellen Rahmen bzw. wie gespeichert)
export interface AufgeloesterOrt {
  p: Vec3;
  achse: Vec3; // aus dem Körper heraus
  x: Vec3; // Querrichtung ⊥ achse
  tiefe?: number;
  flaeche?: Tag;
}

export interface MerkmalArt {
  art: string; // „inlay-tasche“, „bohrung“ …
  version?: number; // höchste Merkmal-Version, die diese Art nachrechnen kann (Standard 1)
  // Parameter einer älteren Merkmal-Version auf die aktuelle heben (beim Lesen eines 0.8-Projekts, daten/migration.ts)
  migrieren?(alt: Readonly<Record<string, unknown>>, von: number): Record<string, unknown>;
  // Werkzeuge des Merkmals an seinen Orten (G5-Daten, körperlokal) – rein; Abzug geht in den gemeinsamen Boolean
  werkzeuge(m: Merkmal, orte: readonly AufgeloesterOrt[]): Werkzeug[];
  // Nach einem Erzeuger-Neubau (neue basis): passt das Merkmal an seinen (neu ausgewerteten) Orten noch? Grund, wenn
  // nicht – dann verwaist –, sonst null. Inlay: die Tasche liegt samt Randabstand ganz auf ihrer Fläche.
  pruefen?(kern: KernV2, b: { basis: Handle; info: () => Promise<Info>; signal?: AbortSignal }, m: Merkmal, orte: readonly AufgeloesterOrt[]): Promise<string | null>;
  // Abhängige Objekte (Inlay-Einleger) dem nachgerechneten Merkmal nachführen – im selben Schritt (merkmaleUebernehmen)
  nachfuehren?(k: Pick<Kontext, "kern" | "signal" | "belegen">, s: Szene, objekt: string, alt: Merkmal, neu: Merkmal): Promise<{ szene: Szene; hinweise: string[] }>;
}

const arten = new Map<string, MerkmalArt>();
export function merkmalArtAnmelden(a: MerkmalArt): void {
  if (arten.has(a.art)) throw new Error(`Merkmal-Art doppelt angemeldet: ${a.art}`);
  arten.set(a.art, a);
}
export const merkmalArtAbmelden = (art: string): void => void arten.delete(art); // Tests
export const merkmalArt = (art: string): MerkmalArt | undefined => arten.get(art);

// Kann diese Version die Merkmale des Körpers nachrechnen? Sonst bleibt sein Erzeuger gesperrt (statt sie still zu
// verlieren). Für erzeuger/registry.ts bearbeitbar – ersetzt dort die Pauschalsperre aus W1.
export function merkmaleSperre(o: SzObjekt): { ok: false; sperre: "merkmale"; grund: string } | null {
  if (o.art !== "koerper") return null;
  for (const m of o.merkmale ?? []) {
    const a = arten.get(m.art);
    if (!a) return { ok: false, sperre: "merkmale", grund: `„${o.name}“ trägt ein Merkmal „${m.art}“, das diese Formwerk-Version nicht nachrechnen kann – nur Rückgängig` };
    if (m.version > (a.version ?? 1)) return { ok: false, sperre: "merkmale", grund: `„${o.name}“: Merkmal „${m.art}“ v${m.version} mit neuerer Formwerk-Version erstellt – nur lesbar` };
  }
  return null;
}

// ── Bezugs-Anker (rein) ────────────────────────────────────────────────────────────────────────────────────

export type Rahmen = Bezug["rahmen"];
const ANKER_TOL = 1e-6;
export const rahmenNormale = (r: Rahmen): Vec3 => einheit(kreuz(r.u, r.v));
// (u, v, n)-Komponenten → körperlokal und zurück
const ausRahmen = (r: Rahmen, d: Vec3): Vec3 => plus(plus(mal(r.u, d[0]), mal(r.v, d[1])), mal(rahmenNormale(r), d[2]));
const inRahmen = (r: Rahmen, d: Vec3): Vec3 => [punkt(d, r.u), punkt(d, r.v), punkt(d, rahmenNormale(r))];

// u und v Einheitsvektoren und senkrecht (der Erzeuger liefert sie so; sonst wäre „mm entlang u“ falsch)
export const rahmenGueltig = (r: Rahmen): boolean =>
  [r.ursprung, r.u, r.v].every((v) => v.every(Number.isFinite)) && Math.abs(laenge(r.u) - 1) <= ANKER_TOL && Math.abs(laenge(r.v) - 1) <= ANKER_TOL && Math.abs(punkt(r.u, r.v)) <= ANKER_TOL;

// Querrichtung ⊥ achse: die gegebene, sonst u (bzw. v) des Rahmens, auf die Ebene ⊥ achse projiziert
function querrichtung(achse: Vec3, ...kandidaten: Vec3[]): Vec3 {
  for (const k of kandidaten) {
    const q = minus(k, mal(achse, punkt(k, achse)));
    if (laenge(q) > 1e-6) return einheit(q);
  }
  return einheit(kreuz(achse, Math.abs(achse[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
}

// Ort eines Ankers im Rahmen seiner Bezugsfläche (körperlokal)
export function ankerOrt(a: Anker, r: Rahmen): { p: Vec3; achse: Vec3; x: Vec3 } {
  const achse = einheit(ausRahmen(r, a.richtung));
  return { p: plus(plus(r.ursprung, mal(r.u, a.u)), mal(r.v, a.v)), achse, x: querrichtung(achse, ...(a.x ? [ausRahmen(r, a.x)] : []), r.u, r.v) };
}

// Umkehrung für Merkmal-Erzeuger (Inlay, später „Bohrung als Merkmal“): körperlokaler Ort → Anker auf der Fläche `bezug`
export function ankerAus(bezug: string, r: Rahmen, p: Vec3, achse: Vec3, x?: Vec3): Anker {
  const d = minus(p, r.ursprung);
  return { bezug, u: punkt(d, r.u), v: punkt(d, r.v), richtung: einheit(inRahmen(r, achse)), ...(x && { x: einheit(inRahmen(r, x)) }) };
}

// Gespeicherter Ort ohne Anker (bzw. verwaist): wie er steht
const ortWieGespeichert = (o: Ort): AufgeloesterOrt => ({ p: o.p, achse: o.achse, x: o.x, ...(o.tiefe !== undefined && { tiefe: o.tiefe }), ...(o.flaeche !== undefined && { flaeche: o.flaeche }) });

// ── Nachrechnen (Kern) ─────────────────────────────────────────────────────────────────────────────────────

export interface NachrechnenEingabe {
  basis: Handle; // Erzeuger-Ergebnis (bzw. die unveränderte basis), körperlokal
  merkmale: readonly Merkmal[];
  // Bezugsflächen des Erzeugers in DIESEM Bau – dann werden die Anker neu ausgewertet (auch verwaiste: passt der Bezug
  // wieder, sind sie wieder aktiv). Ohne: die basis ist unverändert (Merkmal löschen, Invariante) – die Orte gelten wie
  // gespeichert, verwaiste bleiben verwaist. Der Generator-Ablauf gibt immer ein Feld (notfalls []) mit.
  bezuege?: readonly Bezug[];
  signal?: AbortSignal;
  belegen?: (h: Handle) => void; // jedes neue Handle (Werkzeuge ohne Cache, Ergebnis)
  // Werkzeuge über den Teil-Cache (G5): eine Sitzung (der Aufrufer hält sie) oder ein Werkzeugbau – dann nimmt das
  // Nachrechnen selbst eine Sitzung bis zum Ergebnis (ohne Sitzung wären fertige Werkzeuge schon verdrängbar,
  // GPT-Fund W2-1). Ohne Cache entstehen sie frisch und gehen danach.
  cache?: TeilCache | Werkzeugbau;
}

export interface NachrechnenErgebnis {
  handle: Handle; // basis − ⋃ Werkzeuge der aktiven Merkmale; = basis, wenn keines aktiv ist
  merkmale: Merkmal[]; // Orte im neuen Rahmen, flaechen neu, verwaist gesetzt bzw. aufgehoben
  historie: TagHistorie | null; // des Booleans (null: keiner)
  verwaist: string[]; // Ids der verwaisten Merkmale
  hinweise: string[];
}

const zahl = (v: number) => String(Math.round(v * 1000) / 1000).replace(".", ",");

type Pruefung = { ok: true; bezug: Bezug } | { ok: false; grund: string };

// Anker gegen den neuen Bau: Rolle da, Fläche eben mit der Rahmen-Normale, Punkt auf der (begrenzten) Fläche
async function ankerPruefen(kern: KernV2, basis: Handle, info: () => Promise<Info>, a: Anker, bezuege: readonly Bezug[], signal?: AbortSignal): Promise<Pruefung> {
  const kandidaten = bezuege.filter((b) => b.rolle === a.bezug);
  if (!kandidaten.length) return { ok: false, grund: `Bezug „${a.bezug}“ fehlt` };
  let grund = `Fläche „${a.bezug}“ fehlt`;
  for (const b of kandidaten) {
    if (!rahmenGueltig(b.rahmen)) {
      grund = `Rahmen von „${a.bezug}“ ist ungültig`;
      continue;
    }
    const n = rahmenNormale(b.rahmen);
    const f = (await info()).flaechen.find((x) => x.tag === b.tag);
    if (!f) continue;
    if (f.typ !== "eben" || !f.ebene || laenge(minus(einheit(f.ebene.normale), n)) > ANKER_TOL) {
      grund = `Fläche „${a.bezug}“ zeigt nicht mehr in Richtung des Bezugs`;
      continue;
    }
    const p = ankerOrt(a, b.rahmen).p;
    if (Math.abs(punkt(minus(p, f.ebene.ursprung), n)) > ANKER_TOL) {
      grund = `Bezug „${a.bezug}“ liegt nicht in seiner Fläche`;
      continue;
    }
    const d = await kern.anfrage("messen", { a: { handle: basis, tag: b.tag }, b: { punkt: p } }, { signal });
    if (d.abstand <= ANKER_TOL) return { ok: true, bezug: b };
    grund = `Ort (u ${zahl(a.u)}, v ${zahl(a.v)}) liegt nicht mehr auf „${a.bezug}“`;
  }
  return { ok: false, grund };
}

// Merkmale auf eine (neue) basis rechnen. Wirft, wenn eine Art unbekannt ist (merkmaleSperre verhindert das vorher)
// oder der Kern scheitert; verwaiste Merkmale sind kein Fehler.
export async function merkmaleNachrechnen(kern: KernV2, e: NachrechnenEingabe): Promise<NachrechnenErgebnis> {
  const opt = { signal: e.signal };
  let infoP: Promise<Info> | null = null;
  const info = () => (infoP ??= kern.anfrage("info", { handle: e.basis }, opt));
  const hinweise: string[] = [];
  const verwaist: string[] = [];
  const aktiv: { m: Merkmal; orte: Ort[]; werkzeuge: Werkzeug[] }[] = [];
  const aus: Merkmal[] = [];
  // Verwaist: deaktiviert erhalten – Daten (Orte, Anker) wie bisher, nicht abgezogen, mit Hinweis beim Übergang
  const verwaisen = (m: Merkmal, grund: string) => {
    verwaist.push(m.id);
    aus.push(m.verwaist ? m : { ...m, verwaist: true });
    if (!m.verwaist) hinweise.push(`Merkmal „${m.art}“ verwaist (${grund}) – deaktiviert, neu platzieren oder löschen`);
  };
  for (const m of e.merkmale) {
    const art = arten.get(m.art);
    if (!art) throw new Error(`Merkmal „${m.art}“ ist dieser Formwerk-Version unbekannt – nicht nachrechenbar`);
    if (m.version > (art.version ?? 1)) throw new Error(`Merkmal „${m.art}“ v${m.version} ist neuer als diese Formwerk-Version`);
    if (m.verwaist && !e.bezuege) {
      verwaist.push(m.id); // ohne neuen Rahmen nicht auswertbar: bleibt, wie es ist
      aus.push(m);
      continue;
    }
    const orte: Ort[] = [];
    let grund: string | null = null;
    for (const o of m.orte) {
      if (!o.anker || !e.bezuege) {
        orte.push(o);
        continue;
      }
      const pr = await ankerPruefen(kern, e.basis, info, o.anker, e.bezuege, e.signal);
      if (!pr.ok) {
        grund = pr.grund;
        break;
      }
      const neu = ankerOrt(o.anker, pr.bezug.rahmen);
      orte.push({ ...o, p: neu.p, achse: neu.achse, x: neu.x, flaeche: pr.bezug.tag });
    }
    // Neue basis: passt das Merkmal an seinen Orten noch (Art-Regel, z. B. Tasche ganz auf ihrer Fläche)? Auch für Orte
    // ohne Anker (körperlokal, ältere Projekte) – die folgen ihrer Fläche nicht und dürfen nicht still danebenliegen
    if (grund === null && e.bezuege && art.pruefen) grund = await art.pruefen(kern, { basis: e.basis, info, signal: e.signal }, m, orte.map(ortWieGespeichert));
    if (grund !== null) {
      verwaisen(m, grund);
      continue;
    }
    const werkzeuge = art.werkzeuge(m, orte.map(ortWieGespeichert));
    if (!werkzeuge.length) throw new Error(`Merkmal „${m.art}“ (${m.id}) liefert kein Werkzeug`);
    aktiv.push({ m, orte, werkzeuge });
  }
  const wiederAktiv = (m: Merkmal) => {
    if (m.verwaist) hinweise.push(`Merkmal „${m.art}“ trifft seinen Bezug wieder – wieder aktiv`);
  };
  if (!aktiv.length) return { handle: e.basis, merkmale: aus, historie: null, verwaist, hinweise }; // alle verwaist

  // Werkzeuge bauen (Cache: gleiche Werkzeuge einmal), ihre Flächen-Tags lesen, EIN Boolean
  const frisch: Handle[] = [];
  const zwischen: Handle[] = [];
  const sitzung = e.cache instanceof Werkzeugbau ? e.cache.sitzung() : null;
  const cache = sitzung ?? e.cache;
  const bauen = async (w: Werkzeug): Promise<Handle> => {
    if (cache) return cache.werkzeug(w);
    const g = await werkzeugBauen(kern, w, { signal: e.signal, belegen: e.belegen });
    frisch.push(g.handle);
    zwischen.push(...g.zwischen);
    return g.handle;
  };
  try {
    const jeMerkmal: Handle[][] = [];
    for (const a of aktiv) jeMerkmal.push(await Promise.all(a.werkzeuge.map(bauen)));
    const alle = [...new Set(jeMerkmal.flat())];
    const tagsJe = new Map<Handle, Tag[]>();
    for (const h of alle) tagsJe.set(h, (await kern.anfrage("info", { handle: h }, opt)).flaechen.map((f) => f.tag));
    const r = await kern.anfrage("boolean", { art: "abziehen", ziel: e.basis, werkzeuge: alle }, opt);
    e.belegen?.(r.koerper);
    const ergebnis = new Set((await kern.anfrage("info", { handle: r.koerper }, opt)).flaechen.map((f) => f.tag));
    const neuJe = new Map<string, Merkmal>();
    for (const [i, a] of aktiv.entries()) {
      const karte = tagsNachfuehren(jeMerkmal[i].flatMap((h) => tagsJe.get(h) ?? []), r.historie);
      const flaechen = [...new Set([...karte.values()].flat())].filter((t) => ergebnis.has(t));
      // Neue basis und keine einzige Werkzeugfläche im Ergebnis: das Merkmal hat nichts abgezogen (z. B. ein
      // körperlokaler Ort neben dem neu angeordneten Teil) – verwaist statt still verschwunden. Sein Werkzeug ging
      // ins Leere, das Ergebnis ist also basis − die übrigen.
      if (e.bezuege && !flaechen.length) {
        verwaisen(a.m, "trifft den Körper nicht mehr");
        continue;
      }
      wiederAktiv(a.m);
      const { verwaist: _v, ...ohne } = a.m;
      void _v;
      neuJe.set(a.m.id, { ...ohne, orte: a.orte, flaechen });
    }
    const merkmale = e.merkmale.map((m) => neuJe.get(m.id) ?? aus.find((x) => x.id === m.id)!);
    if (!neuJe.size) return { handle: e.basis, merkmale, historie: null, verwaist, hinweise }; // alle verwaist
    return { handle: r.koerper, merkmale, historie: r.historie, verwaist, hinweise };
  } finally {
    sitzung?.abgeben();
    // Ohne Cache: Werkzeuge und Zwischenstände gehen nach der Eigentumsregel (§1.3 Nr. 15)
    if (frisch.length || zwischen.length) void sicherFreigeben(kern, [...frisch, ...zwischen]).catch(() => {});
  }
}

// Invariante prüfen (Tests): handle ≡ basis − ⋃ Werkzeuge der aktiven Merkmale an ihren gespeicherten
// Orten. Volumen gleich und die Schnittmenge so groß wie beide – Volumen allein bewiese nichts (§5.1). Im Befehl
// rufen und `belegen` (k.belegen) mitgeben: sonst kann das Kern-Aufräumen der Oberfläche die Zwischenstände zwischen
// zwei Anfragen wegräumen. Was hier entsteht, geht am Ende nach der Eigentumsregel.
export async function invariantePruefen(kern: KernV2, o: Koerper, opt: { belegen?: (h: Handle) => void; signal?: AbortSignal; tol?: number } = {}): Promise<{ ok: boolean; ist: number; soll: number; schnitt: number; grund?: string }> {
  if (!o.merkmale?.length || o.basisHandle === undefined) return { ok: true, ist: 0, soll: 0, schnitt: 0, grund: "ohne Merkmale" };
  const tol = opt.tol ?? 1e-6;
  const eigene: Handle[] = [];
  const belegen = (h: Handle) => {
    eigene.push(h);
    opt.belegen?.(h);
  };
  try {
    // ohne Bezüge: die gespeicherten (zuletzt ausgewerteten) Orte, verwaiste zählen nicht
    const r = await merkmaleNachrechnen(kern, { basis: o.basisHandle, merkmale: o.merkmale, belegen, signal: opt.signal });
    const vol = async (h: Handle) => (await kern.anfrage("info", { handle: h }, { signal: opt.signal })).volumen;
    const ist = await vol(o.handle);
    if (r.handle === o.handle) return { ok: true, ist, soll: ist, schnitt: ist }; // alle verwaist: handle = basis
    const soll = await vol(r.handle);
    const s = await kern.anfrage("boolean", { art: "schneiden", ziel: o.handle, werkzeuge: [r.handle] }, { signal: opt.signal });
    belegen(s.koerper);
    const schnitt = await vol(s.koerper);
    const grenze = tol * Math.max(1, Math.abs(soll));
    const ok = Math.abs(ist - soll) <= grenze && Math.abs(schnitt - soll) <= grenze;
    return { ok, ist, soll, schnitt, ...(!ok && { grund: `Volumen ${ist} ≠ basis − Werkzeuge ${soll} (Schnitt ${schnitt})` }) };
  } finally {
    void sicherFreigeben(kern, eigene).catch(() => {});
  }
}

// Ein Merkmal löschen (R2: „verwaist – neu platzieren oder löschen“). Verwaist: nur aus der Liste – es war nicht
// abgezogen, das Handle bleibt. Aktiv: aus basis mit den übrigen neu rechnen (Orte wie gespeichert); Flächenfarben auf
// Flächen, die es danach nicht mehr gibt (die Lochwand), fallen weg. Bleibt keines, fällt basis weg. Liefert den neuen
// Körper (für EINEN Schritt des Aufrufers).
export async function merkmalEntfernen(kern: KernV2, o: Koerper, id: string, opt: Pick<NachrechnenEingabe, "signal" | "belegen" | "cache"> = {}): Promise<Koerper> {
  const m = o.merkmale?.find((x) => x.id === id);
  if (!m) throw new Error(`„${o.name}“ hat kein Merkmal ${id}`);
  const rest = o.merkmale!.filter((x) => x.id !== id);
  if (m.verwaist) {
    if (rest.length) return { ...o, merkmale: rest };
    const { merkmale: _m, basisHandle: _b, ...r } = o;
    void _m;
    void _b;
    return r; // nur verwaiste: handle = basis
  }
  if (o.basisHandle === undefined) throw new Error(`„${o.name}“: Merkmale ohne basis – nicht nachrechenbar`);
  const neu = rest.length ? await merkmaleNachrechnen(kern, { basis: o.basisHandle, merkmale: rest, ...opt }) : null;
  const handle = neu?.handle ?? o.basisHandle;
  const tags = new Set((await kern.anfrage("info", { handle }, { signal: opt.signal })).flaechen.map((f) => f.tag));
  const { merkmale: _m, basisHandle: _b, ...r } = o;
  void _m;
  void _b;
  return { ...r, handle, flaechenFarben: o.flaechenFarben.filter(([t]) => tags.has(t)), ...(neu && { merkmale: neu.merkmale, basisHandle: o.basisHandle }) };
}

// ── Einbau in den Generator-Ablauf (G1) ────────────────────────────────────────────────────────────────────

// Teil ↔ vorhandenes Objekt, wie erzeuger/ablauf.ts teileZuordnen sie liefert (Zuordnung.teil/.objekt)
export interface TeilZuordnung {
  teil: TeilErgebnis;
  objekt?: Koerper;
}

// Um uebernahmeBauen (ablauf.ts uebernehmen) gelegt: Teile, deren Objekt Merkmale trägt, werden zuerst auf das neue
// Erzeuger-Ergebnis gerechnet (basis − Werkzeuge, Anker im neuen Rahmen); uebernahmeBauen sieht so schon das
// fertige Handle (Flächenfarben/Maße gegen dessen Tags). Danach werden basisHandle und Merkmale nachgesetzt.
// Ohne Merkmale im Satz: unverändert durchgereicht.
export async function merkmaleUebernehmen<U extends { zustand: Zustand; hinweise: string[] }>(
  k: Pick<Kontext, "kern" | "signal" | "belegen" | "amEnde"> & Partial<Pick<Kontext, "freigeben" | "zustand">>,
  liste: readonly TeilZuordnung[],
  bau: BauErgebnis,
  uebernahme: (bau: BauErgebnis) => Promise<U>,
): Promise<U> {
  const mit = liste.filter((e) => e.objekt?.merkmale?.length);
  if (!mit.length) return uebernahme(bau);
  const cache = k.freigeben && k.zustand ? werkzeugbauFuer(k as Kontext) : undefined;
  const ersatz = new Map<TeilErgebnis, { objekt: Koerper; basis: Handle; r: NachrechnenErgebnis }>();
  const hinweise: string[] = [];
  for (const e of mit) {
    const r = await merkmaleNachrechnen(k.kern, { basis: e.teil.handle, merkmale: e.objekt!.merkmale!, bezuege: e.teil.bezuege ?? [], signal: k.signal, belegen: (h) => k.belegen(h), cache });
    ersatz.set(e.teil, { objekt: e.objekt!, basis: e.teil.handle, r });
    hinweise.push(...r.hinweise.map((h) => (mit.length > 1 ? `${e.objekt!.name}: ${h}` : h)));
  }
  const teile = bau.teile.map((t) => {
    const x = ersatz.get(t);
    return x ? { ...t, handle: x.r.handle } : t;
  });
  const u = await uebernahme({ ...bau, teile });
  let szene = u.zustand.szene;
  for (const x of ersatz.values()) {
    const o = szene.objekte.get(x.objekt.id);
    if (o?.art !== "koerper") continue;
    szene = mitObjekt(szene, { ...o, basisHandle: x.basis, merkmale: x.r.merkmale });
    // Partner der Merkmale (Inlay-Einleger) folgen bzw. bleiben bei verwaisten stehen – im selben Schritt
    for (const neu of x.r.merkmale) {
      const alt = x.objekt.merkmale!.find((m) => m.id === neu.id);
      const art = arten.get(neu.art);
      if (!alt || !art?.nachfuehren) continue;
      const r = await art.nachfuehren(k, szene, x.objekt.id, alt, neu);
      szene = r.szene;
      hinweise.push(...r.hinweise.map((h) => (mit.length > 1 ? `${x.objekt.name}: ${h}` : h)));
    }
  }
  return { ...u, zustand: { ...u.zustand, szene }, hinweise: [...u.hinweise, ...hinweise] };
}
