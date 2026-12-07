import { weltHuelle as skizzenHuelle } from "../skizze/skizze.ts";
import { netzPruefungVon } from "./topologie.ts";
import { schemaObjekt } from "./erzeuger-parameter.ts";
// Kurze Antworten der Fernsteuerung in der Oberfläche: Objekte mit Hülle und Volumen statt Matrix und
// Parametern, Seiten statt endloser Listen, Zahlen gerundet. DOM-frei wie methoden-szene.ts. Die Schemas stehen in
// ergebnisse.ts; die Geometrie-Abbilder (Welt/lokal) hier, damit Szene-Methoden und Fern-Befehle sie teilen.
//
// Hülle und Volumen kommen aus dem Info-Zwischenspeicher (app/infos.ts): nach einem Befehl sind die Infos der neuen
// Körper meist schon da (Fang, Ebenen) – sonst ist es eine Kern-Anfrage je Objekt, nie mehr.

import { infoVon } from "../app/infos.ts";
import { zustand } from "../app/zustand.ts";
import { instanzBlaetter } from "../szene/komponenten.ts";
import { infoZeilen } from "../befehle/rahmen.ts";
import { bearbeitbar, erzeugerDef } from "../erzeuger/registry.ts";
import type { Ebene, FlaechenInfo, Info, KantenInfo, Matrix4 } from "../kern2/protokoll.ts";
import type { NetzDaten, SzObjekt } from "../szene/szene.ts";
import { type AnforderungKurz, type FlaecheKurz, type KanteKurz, type ObjektKurz, mm, mm2, mm3, richtungKurz, vecMm } from "./ergebnisse.ts";
import type { AnforderungBild, EbeneBild, FlaechenBild, GeometrieBild, KantenBild, Vec3 } from "./protokoll.ts";

// ── Rundung (voll: 1e-6) ─────────────────────────────────────────────────────────────────────────────────

export const r6 = (v: number) => {
  const x = Math.round(v * 1e6) / 1e6;
  return Object.is(x, -0) ? 0 : x;
};
export const v6 = (v: readonly number[]): Vec3 => [r6(v[0]!), r6(v[1]!), r6(v[2]!)];
const einheit = (v: readonly number[]): Vec3 => {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
  return [v[0]! / l, v[1]! / l, v[2]! / l];
};

// ── Welt- oder lokale Koordinaten ────────────────────────────────────────────────────────────────────────

export interface Abbildung {
  punkt(p: readonly number[]): Vec3;
  richtung(r: readonly number[]): Vec3; // normiert
  s: number; // Längenfaktor |det|^(1/3)
  detBetrag: number;
}
const EINFACH: Abbildung = { punkt: v6, richtung: (r) => v6(einheit(r)), s: 1, detBetrag: 1 };

export function abbildung(m: Matrix4 | readonly number[] | null): Abbildung {
  if (!m) return EINFACH;
  const det = m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) - m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) + m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!);
  const lin = (v: readonly number[]) => [m[0]! * v[0]! + m[4]! * v[1]! + m[8]! * v[2]!, m[1]! * v[0]! + m[5]! * v[1]! + m[9]! * v[2]!, m[2]! * v[0]! + m[6]! * v[1]! + m[10]! * v[2]!];
  return {
    punkt: (p) => {
      const l = lin(p);
      return v6([l[0]! + m[12]!, l[1]! + m[13]!, l[2]! + m[14]!]);
    },
    // Außennormalen bleiben außen, auch gespiegelt: bei starrer/gleichmäßiger Matrix ist M⁻ᵀ ∥ M
    richtung: (r) => v6(einheit(lin(r))),
    s: Math.cbrt(Math.abs(det)),
    detBetrag: Math.abs(det),
  };
}

export const ebeneBild = (e: Ebene): EbeneBild => ({ ursprung: v6(e.ursprung), normale: v6(e.normale), xRichtung: v6(e.xRichtung) });

export function flaecheBild(f: FlaechenInfo, a: Abbildung): FlaechenBild {
  const b: FlaechenBild = { tag: f.tag, typ: f.typ, flaeche: r6(f.flaeche * a.s * a.s), mitte: a.punkt(f.mitte) };
  if (f.ebene) b.ebene = { ursprung: a.punkt(f.ebene.ursprung), normale: a.richtung(f.ebene.normale), xRichtung: a.richtung(f.ebene.xRichtung) };
  if (f.achse) {
    b.achse = { punkt: a.punkt(f.achse.punkt), richtung: a.richtung(f.achse.richtung), radius: r6(f.achse.radius * a.s) };
    if (f.achse.halbwinkel !== undefined) b.achse.halbwinkel = r6(f.achse.halbwinkel);
    if (f.achse.kleinerRadius !== undefined) b.achse.kleinerRadius = r6(f.achse.kleinerRadius * a.s);
  }
  if (f.kugel) b.kugel = { mitte: a.punkt(f.kugel.mitte), radius: r6(f.kugel.radius * a.s) };
  return b;
}

export function kanteBild(e: KantenInfo, a: Abbildung): KantenBild {
  const b: KantenBild = { tag: e.tag, typ: e.typ, laenge: r6(e.laenge * a.s), a: a.punkt(e.a), b: a.punkt(e.b), mitte: a.punkt(e.mitte) };
  if (e.kreis) b.kreis = { mitte: a.punkt(e.kreis.mitte), normale: a.richtung(e.kreis.normale), radius: r6(e.kreis.radius * a.s) };
  return b;
}

// Hüllquader: die 8 umgerechneten Ecken (bei Drehung etwas zu groß)
export function huelle(info: Pick<Info, "min" | "max">, a: Abbildung): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const p = a.punkt([i & 1 ? info.max[0] : info.min[0], i & 2 ? info.max[1] : info.min[1], i & 4 ? info.max[2] : info.min[2]]);
    for (let j = 0; j < 3; j++) (min[j] = Math.min(min[j]!, p[j]!)), (max[j] = Math.max(max[j]!, p[j]!));
  }
  return { min, max };
}

export function geometrieBild(info: Info, a: Abbildung, mitFlaechen: boolean, mitKanten: boolean): GeometrieBild {
  const { min, max } = huelle(info, a);
  return {
    art: info.art,
    volumen: r6(info.volumen * a.detBetrag),
    flaeche: r6(info.flaeche * a.s * a.s),
    min,
    max,
    gueltig: info.gueltig,
    koerper: info.koerper,
    flaechenAnzahl: info.flaechen.length,
    kantenAnzahl: info.kanten.length,
    ...(mitFlaechen && { flaechen: info.flaechen.map((f) => flaecheBild(f, a)) }),
    ...(mitKanten && { kanten: info.kanten.map((e) => kanteBild(e, a)) }),
  };
}

// ── Netzkörper: Hülle aus den Punkten (Welt), je Netz einmal ─────────────────────────────────────────────

const netzHuellen = new WeakMap<NetzDaten, WeakMap<readonly number[], { min: Vec3; max: Vec3 }>>();
export function netzHuelle(n: NetzDaten, platzierung: readonly number[]): { min: Vec3; max: Vec3 } | null {
  if (n.positionen.length < 3) return null;
  let je = netzHuellen.get(n);
  if (!je) netzHuellen.set(n, (je = new WeakMap()));
  const da = je.get(platzierung);
  if (da) return da;
  const m = platzierung;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const p = n.positionen;
  for (let i = 0; i + 2 < p.length; i += 3) {
    const x = p[i]!;
    const y = p[i + 1]!;
    const z = p[i + 2]!;
    const w: Vec3 = [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!];
    for (let j = 0; j < 3; j++) (min[j] = Math.min(min[j]!, w[j]!)), (max[j] = Math.max(max[j]!, w[j]!));
  }
  const h = { min: vecMm(min), max: vecMm(max) };
  je.set(platzierung, h);
  return h;
}

// ── Objekt kurz ──────────────────────────────────────────────────────────────────────────────────────────

// Ein Objekt in ~140 Zeichen. Hülle in Welt-mm; Volumen nur bei Körpern (Netzkörper: erst mit der Netzprüfung).
export async function objektKurz(o: SzObjekt): Promise<ObjektKurz> {
  const k: ObjektKurz = { id: o.id, name: o.name, art: o.art };
  if ("handle" in o) {
    try {
      const info = await infoVon(o.handle);
      const a = abbildung(o.platzierung);
      const h = huelle(info, a);
      if (Number.isFinite(h.min[0])) {
        k.min = vecMm(h.min);
        k.max = vecMm(h.max);
      }
      if (o.art === "koerper") k.volumen = mm3(info.volumen * a.detBetrag);
    } catch {
      // Kern-Info gescheitert (kaputte Form): das Objekt bleibt ohne Maße sichtbar
    }
  } else if (o.art === "skizze") {
    // Hülle aus dem Modell (ohne Hilfselemente)
    const h = skizzenHuelle(o, (e) => !e.hilfs);
    if (h) (k.min = vecMm(h.min)), (k.max = vecMm(h.max));
  } else if (o.art === "netz") {
    const h = netzHuelle(o.netz, o.platzierung);
    if (h) Object.assign(k, h);
    const p = await netzPruefungVon(o.netz);
    if (p.geschlossen) k.volumen = mm3(Math.abs(p.volumen) * abbildung(o.platzierung).detBetrag);
  } else if (o.art === "instanz") {
    const blaetter = instanzBlaetter(zustand.peek().szene, o);
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    let vol = 0;
    let hatVol = false;
    for (const b of blaetter) {
      if (b.objekt.art === "koerper") {
        try {
          const info = await infoVon(b.objekt.handle);
          const a = abbildung(b.platzierung);
          const h = huelle(info, a);
          if (Number.isFinite(h.min[0])) {
            for (let j = 0; j < 3; j++) (min[j] = Math.min(min[j]!, h.min[j]!)), (max[j] = Math.max(max[j]!, h.max[j]!));
          }
          vol += info.volumen * a.detBetrag;
          hatVol = true;
        } catch {}
      } else if (b.objekt.art === "netz") {
        const h = netzHuelle(b.objekt.netz, b.platzierung);
        if (h) for (let j = 0; j < 3; j++) (min[j] = Math.min(min[j]!, h.min[j]!)), (max[j] = Math.max(max[j]!, h.max[j]!));
        const p = await netzPruefungVon(b.objekt.netz);
        if (p.geschlossen) {
          vol += Math.abs(p.volumen) * abbildung(b.platzierung).detBetrag;
          hatVol = true;
        }
      }
    }
    if (Number.isFinite(min[0])) (k.min = vecMm(min)), (k.max = vecMm(max));
    if (hatVol) k.volumen = mm3(vol);
  }
  if (!o.sichtbar) k.sichtbar = false;
  if (o.gesperrt) k.gesperrt = true;
  // 1.1: „Im Export“ aus (Bezugsteile einer importierten Baugruppe) und Hüllkörper-Darstellung – nur wenn gesetzt
  if ((o.art === "koerper" || o.art === "netz") && o.druckbar === false) k.imExport = false;
  if ((o.art === "koerper" || o.art === "netz") && o.darstellung) k.darstellung = o.darstellung;
  const e = "erzeuger" in o ? o.erzeuger : undefined;
  if (e) k.erzeuger = e.art;
  if (o.gruppe !== undefined) k.gruppe = o.gruppe;
  if (o.art === "ebene") {
    k.ebene = { ursprung: vecMm(o.ebene.ursprung), normale: richtungKurz(o.ebene.normale) };
    if (o.verwaist) k.verwaist = true;
  }
  if ((o.art === "kurve" || o.art === "skizze") && o.ebene) k.ebene = { ursprung: vecMm(o.ebene.ursprung), normale: richtungKurz(o.ebene.normale) };
  if (o.art === "skizze" && o.verwaist) k.verwaist = true;
  if (o.art === "mass") k.wert = mm(o.wert);
  if (o.art === "instanz") k.komponente = o.komponente;
  return k;
}

export function objekteKurz(objekte: readonly SzObjekt[]): Promise<ObjektKurz[]> {
  return Promise.all(objekte.map(objektKurz));
}

// Erzeuger im Kurzbild: Art, ob man ihn ändern kann (sonst warum), auf Wunsch die Parameter ohne interne
export function erzeugerKurz(o: SzObjekt, mitParametern: boolean): { art: string; bearbeitbar: boolean; grund?: string; parameter?: Record<string, unknown> } | undefined {
  const e = "erzeuger" in o ? o.erzeuger : undefined;
  if (!e) return undefined;
  const b = bearbeitbar(o);
  const k: { art: string; bearbeitbar: boolean; grund?: string; parameter?: Record<string, unknown> } = { art: e.art, bearbeitbar: b.ok };
  if (!b.ok) k.grund = b.grund;
  if (mitParametern) k.parameter = oeffentlicheParameter(e.art, e.parameter);
  return k;
}

// Interne Parameter (BREP-Text der Scharnier-Quelle, Bezüge der letzten Öffnung …) markieren die Pakete mit
// .meta({ intern: true }) an ihrem Schema; das Fern-Bild lässt sie weg
export function oeffentlicheParameter(art: string, parameter: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const intern = internSchluessel(art);
  if (art === "rezept") for (const k of ["rezept", "ergebnis", "lage"]) intern.add(k); // auch ohne angemeldete Art (Datei aus einer anderen Instanz)
  const aus: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parameter)) if (!intern.has(k)) aus[k] = typeof v === "number" ? mm(v) : v;
  return aus;
}

export function internSchluessel(art: string): Set<string> {
  const original = erzeugerDef(art)?.schema;
  const schema = (original ? schemaObjekt(original) : undefined) as unknown as { shape?: Record<string, { meta?: () => unknown }> } | undefined;
  const aus = new Set<string>();
  for (const [k, s] of Object.entries(schema?.shape ?? {})) {
    const meta = typeof s?.meta === "function" ? (s.meta() as { intern?: unknown } | undefined) : undefined;
    if (meta?.intern === true) aus.add(k);
  }
  return aus;
}

// ── Offene Frage kurz ────────────────────────────────────────────────────────────────────────────────────

export function anforderungKurz(a: AnforderungBild): AnforderungKurz {
  const k: AnforderungKurz = { hinweis: a.hinweis, beispiel: [...a.beispiel] };
  const felder = a.felder.map((f) => `${f.id ?? f.name}${f.einheit ? ` [${f.einheit}]` : ""}${f.wert !== undefined ? ` = ${f.wert}` : f.text !== undefined ? ` = "${f.text}"` : f.an !== undefined ? ` = ${f.an ? "an" : "aus"}` : ""}`);
  if (felder.length) k.felder = felder;
  const optionen = [...a.wahl.filter((o) => !o.gesperrt).map((o) => `${o.wert}${o.an ? " (an)" : ""}`), ...a.gruppen.map((g) => `${g.id}=${g.optionen.filter((o) => !o.gesperrt).map((o) => `${o.wert}${o.an ? "*" : ""}`).join("|")}`)];
  if (optionen.length) k.optionen = optionen;
  if (a.abgelehnt) k.abgelehnt = a.abgelehnt.grund;
  const info = a.info.slice(0, 5).map((i) => (i.name ? `${i.name}: ${i.wert}` : i.wert));
  if (info.length) k.info = info;
  return k;
}

// Infozeilen einer Frage als Texte (≤ 5)
export const infoTexte = (info: Parameters<typeof infoZeilen>[0]): string[] =>
  infoZeilen(info)
    .slice(0, 5)
    .map((z) => (z.name ? `${z.name}: ${z.wert}` : z.wert));

// ── Flächen und Kanten kurz ──────────────────────────────────────────────────────────────────────────────

export function flaecheKurz(f: FlaechenBild): FlaecheKurz {
  const k: FlaecheKurz = { tag: f.tag, typ: f.typ, flaeche: mm2(f.flaeche), mitte: vecMm(f.mitte) };
  if (f.ebene) k.normale = richtungKurz(f.ebene.normale);
  const radius = f.achse?.radius ?? f.kugel?.radius;
  if (radius !== undefined) k.radius = mm(radius);
  if (f.achse) k.achse = richtungKurz(f.achse.richtung);
  return k;
}

export function kanteKurz(e: KantenBild): KanteKurz {
  const k: KanteKurz = { tag: e.tag, typ: e.typ, laenge: mm(e.laenge), a: vecMm(e.a), b: vecMm(e.b) };
  if (e.kreis) k.radius = mm(e.kreis.radius);
  return k;
}

// ── Seiten ───────────────────────────────────────────────────────────────────────────────────────────────

// Eine Seite aus einer Liste: ab `ab`, höchstens `max` Einträge und – mit Budget – höchstens so viele Zeichen JSON
// (mindestens ein Eintrag, damit es immer weitergeht). weiterAb: wo die nächste Seite beginnt.
export function seite<T>(liste: readonly T[], o: { max?: number; ab?: number; budget?: number }): { teil: T[]; mehr: boolean; weiterAb?: number } {
  const ab = Math.min(o.ab ?? 0, liste.length);
  const ende = Math.min(liste.length, ab + (o.max ?? liste.length));
  const teil: T[] = [];
  let zeichen = 0;
  for (let i = ab; i < ende; i++) {
    if (o.budget !== undefined) {
      zeichen += JSON.stringify(liste[i]).length + 1;
      if (zeichen > o.budget && teil.length > 0) break;
    }
    teil.push(liste[i]!);
  }
  const naechste = ab + teil.length;
  return naechste < liste.length ? { teil, mehr: true, weiterAb: naechste } : { teil, mehr: false };
}

// ── Kurzformen für Methoden anderer Module (Nachbearbeitung im Verteiler) ────────────────────────────────

// erzeuger.setzen (erzeuger/ablauf.ts): die geänderten Objekte kurz, Infozeilen als Texte, Hinweise als Warnungen
export async function erzeugerAusgabe(
  r: { daten?: Record<string, unknown>; id: string; geaendert: string[]; info: { name?: string; wert: string }[]; hinweise: string[]; stand: number },
  ausgabe: "kurz" | "voll" | "ids" | undefined,
  objekt: (id: string) => SzObjekt | undefined,
): Promise<unknown> {
  if (ausgabe === undefined || ausgabe === "voll") return r;
  const geaendert = ausgabe === "ids" ? [...r.geaendert] : await objekteKurz(r.geaendert.map(objekt).filter((o) => o !== undefined));
  const info = r.info.slice(0, 5).map((i) => (i.name ? `${i.name}: ${i.wert}` : i.wert));
  return { ...(r.daten && {daten:r.daten}), ok: true, befehl: "erzeuger.setzen", status: "fertig", stand: r.stand, neu: [], geaendert, entfernt: [], ...(info.length && ausgabe === "kurz" && { info }), ...(r.hinweise.length && { warnungen: [...r.hinweise] }) };
}

// datei.importieren (werkzeuge/datei.ts über _intern.dateiImport): die neuen Objekte kurz
export async function importAusgabe(
  r: { pfad: string; koerper: { id: string; lageHinweis?: string }[]; objekte?: { id: string }[]; warnungen: string[]; stand: number; format?: string },
  ausgabe: "kurz" | "voll" | "ids" | undefined,
  objekt: (id: string) => SzObjekt | undefined,
): Promise<unknown> {
  if (ausgabe === undefined || ausgabe === "voll") return r;
  const ids = [...new Set([...(r.objekte ?? r.koerper).map((x) => x.id)])];
  const neu = ausgabe === "ids" ? ids : await objekteKurz(ids.map(objekt).filter((o) => o !== undefined));
  const lageHinweise = r.koerper.filter((o) => o.lageHinweis).map((o) => ({id:o.id,hinweis:o.lageHinweis}));
  return { ...(lageHinweise.length && {daten:{lageHinweise}}), ok: true, befehl: "datei.importieren", status: "fertig", pfad: r.pfad, ...(r.format && { format: r.format }), stand: r.stand, neu, geaendert: [], entfernt: [], ...(r.warnungen.length && { warnungen: [...r.warnungen] }) };
}
