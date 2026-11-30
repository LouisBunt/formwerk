// Kollisionsprüfung einer Szene (1.1): Körper und Netzkörper wählen, Breitphase über die Hüllen der Teile im Umfang
// (ohne zu tessellieren: eigener Hüllen-Speicher je Handle, sonst schon bekannte Infos, das Anzeige-Netz der Ansicht oder
// `info`), Netze nur für Körper in nahen Paaren (feine Qualität, zwischengespeichert je Handle), Schmalphase im Worker
// (analyse/kollision-start.ts) und – wahlweise – die exakte Bestätigung im Kern: kürzester Abstand (`messen`) und
// gemeinsames Volumen, Oberfläche und Hülle (`boolean schneiden`) an eingebackenen Kopien, die danach wieder frei werden.
// Der Kern bestätigt höchstens EXAKT_MAX Paare, zuerst die, deren Urteil er ändern kann (kernRang). Lesend: kein
// Verlaufsschritt, die Szene bleibt, wie sie ist. Gemeinsam für den Befehl „Kollisionen prüfen“ (kollision.ts) und die
// Fern-Methode kollisionen.pruefen (fern/methoden-kollision.ts).
//
// Was geprüft wird: Körper und Netzkörper (Instanzen, Kurven, Flächen, Ebenen, Skizzen und Maße nicht); Ausgeblendete
// nur auf Wunsch. Netzkörper gehen nur über ihr Netz (exakt nur, wenn beide Teile Körper sind).

import { anzeigeHuelle, infoFertig, lokaleHuelleFertig } from "../app/infos.ts";
import { k } from "../app/zustand.ts";
import { schmalphaseAsync } from "../analyse/kollision-start.ts";
import { type Befund, befundeSortieren, befundVon, breitphase, einordnen, type Exakt, flachOffen, type HuellEintrag, kernRang, type KollisionsKoerper, type KollisionsUmfang, type RohBefund, VOLUMEN_NULL } from "../analyse/kollision.ts";
import type { Handle, KernV2, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import type { Szene, SzObjekt } from "../szene/szene.ts";
import { anwenden, istEins } from "./mathe.ts";
import { sicherFreigeben } from "./werkzeugbau.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

type Teil = Extract<SzObjekt, { art: "koerper" | "netz" }>;
export const istPruefbar = (o: SzObjekt | undefined): o is Teil => o?.art === "koerper" || o?.art === "netz";

export interface KollisionsAuftrag {
  umfang: KollisionsUmfang; // Objekt-Ids
  mindestabstand: number;
  toleranz: number;
  exakt: boolean; // gefundene Paare im Kern bestätigen
  gruppenAuslassen: boolean;
  gesperrteAuslassen: boolean;
  ausgeblendete: boolean; // auch Ausgeblendete prüfen
}

export const KOLLISION_START = Object.freeze({ mindestabstand: 0, toleranz: 0.01, exakt: true, gruppenAuslassen: false, gesperrteAuslassen: true, ausgeblendete: false });
// So viele Paare bestätigt der Kern höchstens – zuerst die, deren Urteil kippen kann, dann die Befunde nach Schwere,
// Flächenkontakte zuletzt (kernRang); der Rest bleibt beim Netz (je Paar ein messen bzw. boolean: 200 Paare ≈ einige
// Sekunden im WASM-Kern). Sichere Berührungen und Flächenkontakte ohne Befund kosten nichts – dort ändert der Kern nichts.
export const EXAKT_MAX = 200;
const RAND_NETZ = 0.05; // Zugabe der Breitphase für den Netzfehler (feine Netze: Sehne ≤ 0,01 mm je Körper)

export interface KollisionsBefund extends Befund {
  aName: string;
  bName: string;
}

export interface KollisionsBericht {
  befunde: KollisionsBefund[];
  beruehrungen: number;
  koerper: number;
  paare: number;
  ausgelassen: { gruppe: number; gesperrt: number };
  dreiecke: number;
  exakt: number; // Paare, die der Kern bestätigt hat
  netzOnly: number; // Befunde nur aus dem Netz (Netzkörper, über EXAKT_MAX)
  unsicher: number; // knappe Paare, deren Urteil der Kern ändern könnte, ohne Bestätigung (über EXAKT_MAX, Kernfehler)
  dauerMs: number;
  auftrag: KollisionsAuftrag;
  umfang: KollisionsUmfang; // was wirklich geprüft wurde: nur Körper und Netzkörper, Ausgeblendete nur auf Wunsch
}

export interface KollisionsRueckmeldung {
  signal?: AbortSignal;
  fortschritt?: (anteil: number, text: string) => void;
}

// ── Netze (fein, je Kern und Handle zwischengespeichert) ──────────────────────────────────────────────────

interface Netzchen {
  positionen: Float32Array;
  indizes: Uint32Array;
  toleranz: number;
}
const NETZE_MAX = 1000, DREIECKE_MAX = 3_000_000; // ≈ 70 MB Punkte und Indizes (wie analyse/bvh.ts)
const netzAblagen = new WeakMap<KernV2, Map<Handle, { p: Promise<Netzchen>; dreiecke: number }>>();

function feinesNetzVon(kern: KernV2, h: Handle): Promise<Netzchen> {
  let a = netzAblagen.get(kern);
  if (!a) netzAblagen.set(kern, (a = new Map()));
  const da = a.get(h);
  if (da) {
    a.delete(h);
    a.set(h, da);
    return da.p;
  }
  const eintrag = {
    p: kern.anfrage("tessellieren", { handle: h, qualitaet: "fein" }).then((n) => ({ positionen: n.positionen, indizes: n.indizes, toleranz: n.toleranz })),
    dreiecke: 0,
  };
  a.set(h, eintrag);
  const ablage = a;
  eintrag.p.then(
    (n) => {
      eintrag.dreiecke = n.indizes.length / 3;
      let summe = 0;
      for (const e of ablage.values()) summe += e.dreiecke;
      for (const [k0, e] of ablage) {
        if (ablage.size <= NETZE_MAX && summe <= DREIECKE_MAX) break;
        if (e === eintrag) continue;
        ablage.delete(k0);
        summe -= e.dreiecke;
      }
    },
    () => ablage.get(h) === eintrag && ablage.delete(h),
  );
  return eintrag.p;
}

// ── Hüllen ───────────────────────────────────────────────────────────────────────────────────────────────

// Lokale Hülle je Kern und Handle (Shapes sind unveränderlich, Handles kommen nie zweimal vor): nur zwei Punkte, darum
// ein eigener Speicher so groß wie große Szenen – der Info-Speicher (app/infos.ts) ist nach Größe begrenzt, bei vielen
// großen Teilen verfehlte die Breitphase sonst jedes Mal. Woher: schon bekannte Info, die gemerkte Hülle aus Info oder
// gezeichnetem Netz (app/infos.ts, ± ihre Toleranz – auch die grob gezeichneten Importe großer Baugruppen), das
// Anzeige-Netz der Ansicht (± Sehne), sonst `huelle` im Kern (seit 1.2: ≈ 1 ms; `info` brauchte bei vielen Flächen
// ≈ 100 ms für eine Platte mit 100 Bohrungen).
type Huelle = { min: Vec3; max: Vec3 };
const HUELLEN_MAX = 20_000;
const huellenAblagen = new WeakMap<KernV2, Map<Handle, Promise<Huelle>>>();

function lokaleHuelle(kern: KernV2, h: Handle): Promise<Huelle> {
  let a = huellenAblagen.get(kern);
  if (!a) huellenAblagen.set(kern, (a = new Map()));
  const da = a.get(h);
  if (da) {
    a.delete(h);
    a.set(h, da);
    return da;
  }
  const i = infoFertig(h);
  const l = i ? undefined : lokaleHuelleFertig(h);
  const sofort = i
    ? { min: i.min, max: i.max }
    : l
      ? { min: l.min.map((v) => v - l.toleranz) as Vec3, max: l.max.map((v) => v + l.toleranz) as Vec3 }
      : anzeigeHuelle(h);
  const p = sofort ? Promise.resolve(sofort) : kern.anfrage("huelle", { handle: h }).then((x) => ({ min: x.min, max: x.max }));
  const ablage = a;
  ablage.set(h, p);
  p.catch(() => ablage.get(h) === p && ablage.delete(h));
  if (ablage.size > HUELLEN_MAX) ablage.delete(ablage.keys().next().value!);
  return p;
}

async function huelle(kern: KernV2, o: Teil): Promise<Huelle> {
  const m = o.platzierung as Matrix4;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const dazu = (p: Vec3) => {
    for (let i = 0; i < 3; i++) (min[i] = Math.min(min[i], p[i])), (max[i] = Math.max(max[i], p[i]));
  };
  if (o.art === "netz") {
    const q = o.netz.positionen;
    for (let i = 0; i + 2 < q.length; i += 3) dazu(anwenden(m, [q[i], q[i + 1], q[i + 2]]));
  } else {
    // Ecken der lokalen Hülle in Weltlage: bei gedrehten Körpern etwas zu groß – für die Breitphase genügt das
    const l = await lokaleHuelle(kern, o.handle);
    for (let e = 0; e < 8; e++) dazu(anwenden(m, [e & 1 ? l.max[0] : l.min[0], e & 2 ? l.max[1] : l.min[1], e & 4 ? l.max[2] : l.min[2]]));
  }
  return { min, max };
}

// ── Prüfen ───────────────────────────────────────────────────────────────────────────────────────────────

const abgebrochen = () => Object.assign(new Error("abgebrochen"), { code: "abgebrochen" as const, name: "KollisionAbgebrochen" });

/** Die Objekte, die im Auftrag geprüft würden (Ids in Szenen-Reihenfolge). */
export function pruefTeile(s: Szene, a: Pick<KollisionsAuftrag, "ausgeblendete">): Teil[] {
  return [...s.objekte.values()].filter((o): o is Teil => istPruefbar(o) && (a.ausgeblendete || o.sichtbar !== false));
}

export async function kollisionenSzene(s: Szene, a: KollisionsAuftrag, r: KollisionsRueckmeldung = {}): Promise<KollisionsBericht> {
  const t0 = performance.now();
  const kern = k();
  const weiter = () => {
    if (r.signal?.aborted) throw abgebrochen();
  };
  const alleTeile = pruefTeile(s, a);
  // Umfang auf Prüfbares beschränken (Kurven, Ebenen … in einer Liste stören nicht, sie zählen nur nicht)
  const ids = new Set(alleTeile.map((o) => o.id));
  const nurDa = (l: readonly string[]) => [...new Set(l)].filter((id) => ids.has(id));
  const umfang: KollisionsUmfang = a.umfang.art === "alle" ? a.umfang : a.umfang.art === "liste" ? { art: "liste", ids: nurDa(a.umfang.ids) } : { art: "gegen", a: nurDa(a.umfang.a), b: nurDa(a.umfang.b) };
  // Hüllen nur für Teile im Umfang („Auswahl untereinander“ in einer großen Szene fragt nicht jedes Teil ab)
  const imUmfang = umfang.art === "alle" ? null : new Set(umfang.art === "liste" ? umfang.ids : [...umfang.a, ...umfang.b]);
  const teile = imUmfang ? alleTeile.filter((o) => imUmfang.has(o.id)) : alleTeile;
  r.fortschritt?.(0, tr`Hüllen von ${teile.length} Teilen`);
  const boxen: HuellEintrag[] = [];
  for (const o of teile) {
    weiter();
    const h = await huelle(kern, o);
    boxen.push({ id: o.id, ...h, ...(o.gruppe !== undefined && { gruppe: o.gruppe }), ...(o.gesperrt && { gesperrt: true }) });
  }
  weiter();
  const bp = breitphase(boxen, umfang, Math.max(a.mindestabstand, a.toleranz) + RAND_NETZ, a);
  const paare = bp.paare.map(([i, j]) => [boxen[i].id, boxen[j].id] as [string, string]);
  // Netze nur für Teile in Paaren
  const brauchen = [...new Set(paare.flat())];
  const koerper: KollisionsKoerper[] = [];
  for (const [nr, id] of brauchen.entries()) {
    weiter();
    if (nr % 8 === 0) r.fortschritt?.((0.25 * nr) / Math.max(1, brauchen.length), tr`Netze ${nr}/${brauchen.length}`);
    const o = s.objekte.get(id) as Teil;
    const netz = o.art === "netz" ? { positionen: o.netz.positionen, indizes: o.netz.indizes, toleranz: 0 } : await feinesNetzVon(kern, o.handle);
    koerper.push({ id, netz, ...(!istEins(o.platzierung as Matrix4) && { matrix: o.platzierung as Matrix4 }), ...(o.gruppe !== undefined && { gruppe: o.gruppe }), ...(o.gesperrt && { gesperrt: true }) });
  }
  weiter();
  const optionen = { mindestabstand: a.mindestabstand, toleranz: a.toleranz, gruppenAuslassen: a.gruppenAuslassen, gesperrteAuslassen: a.gesperrteAuslassen };
  const schmal = await schmalphaseAsync({ koerper, paare, optionen, ...(r.signal && { signal: r.signal }), fortschritt: (x, text) => r.fortschritt?.(0.25 + 0.55 * x, text) });
  weiter();

  // Kern-Bestätigung (nur Körper gegen Körper)
  const exakte = new Map<RohBefund, Exakt>();
  let netzOnly = 0, unsicher = 0;
  if (a.exakt) {
    let zaehlen = () => {};
    const kopien = new Map<string, Promise<Handle>>();
    const frei: Handle[] = [];
    const welt = (o: Extract<SzObjekt, { art: "koerper" }>): Promise<Handle> => {
      let p = kopien.get(o.id);
      if (!p) {
        p = istEins(o.platzierung as Matrix4) ? Promise.resolve(o.handle) : kern.anfrage("einbacken", { handle: o.handle, matrix: o.platzierung as Matrix4 }, { signal: r.signal }).then((x) => (frei.push(x.handle), x.handle));
        kopien.set(o.id, p);
      }
      return p;
    };
    // Kern-Schnitt: Volumen, Oberfläche (Dicke) und Hülle (Bereich) – leer heißt Volumen 0
    const schnittVon = async (ha: Handle, hb: Handle): Promise<Exakt> => {
      const h = (await kern.anfrage("boolean", { art: "schneiden", ziel: ha, werkzeuge: [hb] }, { signal: r.signal })).koerper;
      frei.push(h);
      const i = await kern.anfrage("info", { handle: h });
      return i.volumen > VOLUMEN_NULL ? { volumen: i.volumen, flaeche: i.flaeche, min: i.min, max: i.max } : { volumen: 0 };
    };
    try {
      // Nur was der Kern ändern kann, in der Reihenfolge seines Nutzens (kernRang), dann nach Schwere
      const gereiht = schmal.roh
        .filter((f) => s.objekte.get(f.a)?.art === "koerper" && s.objekte.get(f.b)?.art === "koerper")
        .map((f) => ({ f, rang: kernRang(f, a) }))
        .filter((x): x is { f: RohBefund; rang: number } => x.rang !== null)
        .sort((x, y) => x.rang - y.rang || Number(y.f.durchdringung) - Number(x.f.durchdringung) || (y.f.tiefe ?? 0) - (x.f.tiefe ?? 0) || x.f.abstand - y.f.abstand);
      const liste = gereiht.map((x) => x.f);
      // Was knapp ist und unbestätigt bleibt (Budget, Kernfehler), sagt der Bericht
      zaehlen = () => (unsicher = gereiht.filter((x) => x.rang === 0 && !exakte.has(x.f)).length);
      for (const [nr, f] of liste.entries()) {
        weiter();
        if (nr >= EXAKT_MAX) break;
        if (nr % 4 === 0) r.fortschritt?.(0.8 + (0.2 * nr) / Math.max(1, Math.min(EXAKT_MAX, liste.length)), tr`Kern bestätigt ${nr}/${Math.min(EXAKT_MAX, liste.length)}`);
        // Scheitert der Kern an einem Paar (kaputte Form, Boolean geht nicht), bleibt es beim Netz – ein Abbruch nicht
        try {
          const ha = await welt(s.objekte.get(f.a) as Extract<SzObjekt, { art: "koerper" }>);
          const hb = await welt(s.objekte.get(f.b) as Extract<SzObjekt, { art: "koerper" }>);
          // Fläche an Fläche (gemeinsamer Quader ohne Dicke) hat kein gemeinsames Volumen: nur messen (Berührstelle)
          const e: Exakt = f.durchdringung && (!f.flach || flachOffen(f, a)) ? await schnittVon(ha, hb) : {};
          if (!f.durchdringung || !e.volumen) {
            const m = await kern.anfrage("messen", { a: { handle: ha }, b: { handle: hb } }, { signal: r.signal });
            Object.assign(e, { abstand: m.abstand, von: m.pa, nach: m.pb });
            // Netz sagt „frei“, Kern „berührt“: unter der Netzauflösung könnte es überlappen
            if (!f.durchdringung && m.abstand <= 1e-9) Object.assign(e, await schnittVon(ha, hb));
          }
          exakte.set(f, e);
        } catch (x) {
          weiter();
          if ((x as { code?: unknown } | null)?.code === "abgebrochen") throw x;
        }
      }
    } finally {
      zaehlen();
      if (frei.length) await sicherFreigeben(kern, frei).catch(() => {});
    }
  }

  const befunde: KollisionsBefund[] = [];
  let beruehrungen = 0;
  for (const f of schmal.roh) {
    const e = exakte.get(f);
    const art = einordnen(f, a, e);
    if (art === "beruehrung") beruehrungen++;
    if (!art || art === "beruehrung") continue;
    if (!e) netzOnly++;
    befunde.push({ ...befundVon(f, art, e), aName: s.objekte.get(f.a)?.name ?? f.a, bName: s.objekte.get(f.b)?.name ?? f.b });
  }
  befundeSortieren(befunde);
  return { befunde, beruehrungen, koerper: bp.koerper, paare: paare.length, ausgelassen: bp.ausgelassen, dreiecke: schmal.dreiecke, exakt: exakte.size, netzOnly, unsicher, dauerMs: performance.now() - t0, auftrag: a, umfang };
}

// ── Text (Export, Meldung) ───────────────────────────────────────────────────────────────────────────────

const teileText = (n: number) => `${n} ${n === 1 ? tr("Teil") : tr("Teile")}`;
const paareText = (n: number) => `${n} ${n === 1 ? tr("nahes Paar") : tr("nahe Paare")}`;
// gerundet ohne „-0“ (Kern-Hüllen liegen oft um 1e-15 neben der Null)
const zahl = (v: number, stellen = 3) => (Math.round(v * 10 ** stellen) / 10 ** stellen || 0).toLocaleString(gebiet(), { maximumFractionDigits: stellen });
const punktText = (p: Vec3) => `(${p.map((x) => zahl(x)).join("; ")})`;

/** Eine Zeile je Befund, ohne Kopf: „Kollision „A“ – „B“: Volumen 12,5 mm³ · Tiefe 0,5 mm“. */
export function befundZeile(b: KollisionsBefund): string {
  const paar = `„${b.aName}“ – „${b.bName}“`;
  if (b.art === "kollision") return tr`Kollision ${paar}: ${b.volumen !== undefined ? tr`Volumen ${zahl(b.volumen, 2)} mm³ · ` : ""}Tiefe ${zahl(b.tiefe ?? 0)} mm${b.exakt ? "" : tr(" (Netz)")}`;
  return tr`Zu nah ${paar}: Abstand ${zahl(b.abstand)} mm${b.exakt ? "" : tr(" (Netz)")}`;
}

export function zusammenfassung(r: KollisionsBericht): string {
  const k0 = r.befunde.filter((b) => b.art === "kollision").length, n0 = r.befunde.length - k0;
  const teile = [k0 === 0 && n0 === 0 ? tr("Keine Kollision") : [k0 && `${k0} ${k0 === 1 ? tr("Kollision") : tr("Kollisionen")}`, n0 && tr`${n0} zu nah`].filter(Boolean).join(", ")];
  teile.push(`${teileText(r.koerper)}, ${paareText(r.paare)}`);
  if (r.beruehrungen) teile.push(tr`${r.beruehrungen} ${r.beruehrungen === 1 ? tr("Berührung") : tr("Berührungen")} ausgenommen`);
  const aus = r.ausgelassen.gruppe + r.ausgelassen.gesperrt;
  if (aus) teile.push(tr`${aus} Paare ausgelassen (Gruppe/gesperrt)`);
  if (r.unsicher) teile.push(tr`${r.unsicher} ${r.unsicher === 1 ? tr("knappes Paar") : tr("knappe Paare")} ohne Kern-Bestätigung`);
  return teile.join(" · ");
}

/** Bericht als Text (Export): Kopf mit Einstellungen und dem, was geprüft wurde, dann je Befund Paar, Werte und
 *  Punktpaar – höchstens `max` Befunde (Fern: wie die strukturierte Liste), der Rest als „… n weitere“. */
export function berichtText(r: KollisionsBericht, o: { titel?: string; ab?: number; max?: number } = {}): string {
  const a = r.auftrag, u = r.umfang;
  const umfang = u.art === "alle" ? tr("alles gegen alles") : u.art === "liste" ? tr`${teileText(u.ids.length)} untereinander` : tr`${u.a.length} gegen ${teileText(u.b.length)}`;
  const z = [
    o.titel ?? tr("Formwerk – Kollisionen"),
    tr`Umfang: ${umfang} · Mindestabstand ${zahl(a.mindestabstand)} mm · Berührtoleranz ${zahl(a.toleranz)} mm · ${a.exakt ? tr("exakt mit dem Kern bestätigt") : tr("nur Netz")}`,
    zusammenfassung(r),
    "",
  ];
  const ab = o.ab ?? 0, max = o.max ?? r.befunde.length;
  r.befunde.slice(ab, ab + max).forEach((b, i) => {
    z.push(`${ab + i + 1}. ${befundZeile(b)}`);
    z.push(b.art === "kollision" ? tr`   Bereich ${b.min ? `${punktText(b.min)} … ${punktText(b.max!)}` : "–"} · tiefste Stelle ${punktText(b.von)} → ${punktText(b.nach)}` : tr`   Punktpaar ${punktText(b.von)} → ${punktText(b.nach)}`);
  });
  if (r.befunde.length > ab + max) z.push(tr`… ${r.befunde.length - ab - max} weitere`);
  return z.join("\n") + "\n";
}
