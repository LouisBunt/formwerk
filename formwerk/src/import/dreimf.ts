// 3MF und AMF lesen. 3MF: ZIP mit 3D/3dmodel.model (Ziel aus _rels/.rels), Einheit aus <model unit>, je
// <build><item> ein Teil – Komponenten (auch aus anderen Modelldateien, Production-Erweiterung p:path wie bei Bambu/Prusa)
// samt Transformationen aufgelöst. Farben, Materialien und Slicer-Metadaten werden ignoriert. AMF: XML (auch gezippt),
// je <object> ein Teil, Einheit aus <amf unit>; Konstellationen nur mit Verschiebung (Drehung → Warnung).
// Große Netze: Punkte und Dreiecke per regulärem Ausdruck je Objekt-Block statt als Baum (Speicher). Jeder Ausdruck läuft
// linear, auch über Tags ohne Ende: ein Kopf endet am nächsten „<“ (in XML-Attributen steht es nie), Elemente mit Inhalt
// sucht elemente() – sonst suchte der Ausdruck von jedem offenen Tag bis ans Ende des Textes (500 000 offene <build> aus
// einer Datei von 3 KB: Stunden). Attribute liest attributeLesen ebenso linear.
// Aus dem ZIP wird nur entpackt, was gebraucht wird (zip.ts prüft Größen und Datenbereiche vorher): bei 3MF die
// Beziehungen (_rels/.rels) und Modelldateien (*.model), bei AMF die eine .amf. Bevor Komponenten oder Instanzen
// kopiert werden, zählen die Leser, wie viele Einzelteile, Dreiecke und Punkte herauskämen (netzteile.ts, NETZ_*_MAX).

import { strFromU8 } from "fflate";
import { type Affin, AFFIN_EINS, affinMal, dreieckAnzahl, type NetzTeil, netzUmfangPruefen, teilTransformieren, zusammenfassen } from "./netzteile.ts";
import { entitaeten } from "./xml.ts";
import { zipOeffnen } from "./zip.ts";
import { tr } from "../sprache/sprache.ts";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

// mm je Einheit laut 3MF-/AMF-Spezifikation
export const XML_EINHEITEN: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

export interface MehrteilErgebnis {
  teile: NetzTeil[];
  mmJeEinheit: number; // Einheit der Datei in mm
  einheit: string; // wie in der Datei
  warnungen: string[];
}

const ohneSchraeg = (p: string) => p.replace(/^\/+/, "");
const MODELL = /\.model$/i;

// Attribute eines Tags – dasselbe Ergebnis wie der Attribut-Leser in xml.ts, aber linear: dort prüft der Ausdruck von
// jeder Stelle einer Zeichenfolge ohne „=“ bis zu ihrem Ende (400 000 Zeichen: Minuten). Ein Name ist eine ganze solche
// Folge (Leerraum, „=“ und „/“ trennen), dahinter muss „= Wert“ in Anführungszeichen stehen; sonst geht es hinter ihr
// weiter.
const NAME = /[^\s=/]+/y;
const WERT = /\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
export function attributeLesen(s: string): Record<string, string> {
  const a: Record<string, string> = {};
  for (let i = 0; i < s.length; ) {
    NAME.lastIndex = i;
    const n = NAME.exec(s);
    if (!n) {
      i++;
      continue;
    }
    WERT.lastIndex = i + n[0].length;
    const w = WERT.exec(s);
    if (w) a[n[0]] = entitaeten(w[1] ?? w[2] ?? "");
    i = w ? WERT.lastIndex : i + n[0].length;
  }
  return a;
}

// Elemente der Reihe nach wie /<kopf>([\s\S]*?)<ende>/g, aber linear: steht hinter einem Anfang kein Ende, dann auch
// hinter keinem späteren (ein Kopf enthält kein „<“). `kopf` und `ende` mit Flag g; geliefert: Kopf-Treffer und Inhalt.
function* elemente(text: string, kopf: RegExp, ende: RegExp): Generator<{ kopf: RegExpExecArray; inhalt: string; ganz: string }> {
  kopf.lastIndex = 0;
  for (let k = kopf.exec(text); k; k = kopf.exec(text)) {
    ende.lastIndex = kopf.lastIndex;
    const e = ende.exec(text);
    if (!e) return;
    yield { kopf: k, inhalt: text.slice(kopf.lastIndex, e.index), ganz: text.slice(k.index, ende.lastIndex) };
    kopf.lastIndex = ende.lastIndex;
  }
}
const erstes = (text: string, kopf: RegExp, ende: RegExp) => elemente(text, kopf, ende).next().value;

function zahl(s: string | undefined, wo: string): number {
  const v = Number(s);
  if (s === undefined || s.trim() === "" || !Number.isFinite(v)) throw fehler(tr`${wo}: ungültige Zahl „${s ?? ""}“`);
  return v;
}

function transform(s: string | undefined): Affin {
  if (!s) return AFFIN_EINS;
  const w = s.trim().split(/\s+/).map(Number);
  if (w.length !== 12 || !w.every(Number.isFinite)) throw fehler(tr`3MF: ungültige Transformation „${s}“`);
  return w;
}

interface ObjektRoh {
  name: string;
  mesh?: NetzTeil;
  komponenten: { pfad: string; id: string; m: Affin }[];
}

function modellObjekte(text: string, pfad: string): Map<string, ObjektRoh> {
  const objekte = new Map<string, ObjektRoh>();
  for (const o of text.matchAll(/<(?:\w+:)?object\b([^<>]*?)(\/?)>([\s\S]*?)(?:<\/(?:\w+:)?object>|(?=<(?:\w+:)?object\b)|$)/g)) {
    const a = attributeLesen(o[1]);
    const koerper = o[2] === "/" ? "" : o[3];
    const id = a.id;
    if (!id) continue;
    const roh: ObjektRoh = { name: a.name ?? "", komponenten: [] };
    const mesh = erstes(koerper, /<(?:\w+:)?mesh\b/g, /<\/(?:\w+:)?mesh>/g)?.ganz;
    if (mesh) {
      const pos: number[] = [];
      for (const v of mesh.matchAll(/<(?:\w+:)?vertex\b([^<>]*)>/g)) {
        const va = attributeLesen(v[1]);
        pos.push(zahl(va.x, tr("3MF-Punkt")), zahl(va.y, tr("3MF-Punkt")), zahl(va.z, tr("3MF-Punkt")));
      }
      const ind: number[] = [];
      const n = pos.length / 3;
      for (const t of mesh.matchAll(/<(?:\w+:)?triangle\b([^<>]*)>/g)) {
        const ta = attributeLesen(t[1]);
        const v1 = Number(ta.v1), v2 = Number(ta.v2), v3 = Number(ta.v3);
        if (![v1, v2, v3].every((x) => Number.isInteger(x) && x >= 0 && x < n)) throw fehler(tr`3MF: Dreieck mit ungültiger Punktnummer in Objekt ${id}`);
        ind.push(v1, v2, v3);
      }
      roh.mesh = { name: roh.name, positionen: Float32Array.from(pos), indizes: Uint32Array.from(ind) };
    }
    for (const c of koerper.matchAll(/<(?:\w+:)?component\b([^<>]*)>/g)) {
      const ca = attributeLesen(c[1]);
      const ziel = Object.entries(ca).find(([k]) => k === "path" || k.endsWith(":path"))?.[1];
      roh.komponenten.push({ pfad: ziel ? ohneSchraeg(ziel) : pfad, id: ca.objectid, m: transform(ca.transform) });
    }
    objekte.set(id, roh);
  }
  return objekte;
}

export function dreimfLesen(d: Uint8Array, wo = "3MF"): MehrteilErgebnis {
  const zip = zipOeffnen(d, `„${wo}“`);
  // Entpackt werden nur die Beziehungen und Modelldateien – Vorschaubilder, Slicer-Einstellungen und Fremdes nie
  const datei = (pfad: string) => (pfad === "_rels/.rels" || MODELL.test(pfad) ? zip.lesen(pfad) : undefined);
  let haupt = "3D/3dmodel.model";
  const rels = datei("_rels/.rels");
  if (rels) {
    const ziel = /<Relationship\b[^<>]*Type="[^"]*\/3dmodel"[^<>]*>/i.exec(strFromU8(rels))?.[0];
    const t = ziel ? attributeLesen(ziel).Target : undefined;
    if (t) haupt = ohneSchraeg(t);
  }
  if (!(MODELL.test(haupt) && zip.hat(haupt))) haupt = zip.namen.find((n) => MODELL.test(n) && /^3D\//i.test(n)) ?? haupt;
  const hauptDaten = datei(haupt);
  if (!hauptDaten) throw fehler(tr`„${wo}“ ist keine 3MF-Datei – 3D/3dmodel.model fehlt`);
  const text = strFromU8(hauptDaten);
  const modellTag = /<(?:\w+:)?model\b([^<>]*)>/.exec(text)?.[1] ?? "";
  const einheitText = attributeLesen(modellTag).unit ?? "millimeter"; // auch unit='inch' (einfache Anführungszeichen)
  const mm = XML_EINHEITEN[einheitText];
  const warnungen: string[] = [];
  if (mm === undefined) throw fehler(tr`3MF: unbekannte Einheit „${einheitText}“`);

  // Je Modelldatei einmal entpackt und gelesen (die Hauptdatei ist schon Text)
  const modelle = new Map<string, Map<string, ObjektRoh>>([[haupt, modellObjekte(text, haupt)]]);
  const modell = (pfad: string) => {
    let m = modelle.get(pfad);
    if (!m) {
      const roh = datei(pfad);
      if (!roh) throw fehler(tr`3MF: Modelldatei ${pfad} fehlt`);
      m = modellObjekte(strFromU8(roh), pfad);
      modelle.set(pfad, m);
    }
    return m;
  };

  // Vor dem Kopieren zählen, was aufloesen herausbrächte: Einzelteile (jede Kopie eines Netzes), Dreiecke und Punkte, je
  // Objekt einmal gerechnet und gemerkt – ein Objekt, das k-mal vorkommt, zählt k-mal, ohne k-mal gerechnet zu werden.
  // hoehe: die längste Kette darunter, damit auch ein gemerktes Objekt die Tiefengrenze von aufloesen einhält. voll: die
  // Komponenten, unter denen ein Netz liegt – nur ihnen folgt aufloesen. Ein Teilbaum ohne Netz ergäbe nichts, kostete
  // aber jeden seiner Wege (ein Fächer aus leeren Objekten: 2^32 Wege, 0 Einzelteile); so bleibt die Arbeit bei
  // Einzelteile × Tiefe. Gemerkt wird je Objekt selbst (der Eintrag in seiner Modelldatei), nie unter einem Text aus Pfad
  // und Id: beide stehen frei in der Datei (Zip-Namen, &#10; in Attributen), zwei Objekte teilten sich sonst einen Eintrag.
  type Umfang = { teile: number; dreiecke: number; punkte: number; hoehe: number; voll: ObjektRoh["komponenten"] };
  const TIEFE_MAX = 32;
  const zuTief = () => fehler(tr("3MF: Komponenten zu tief verschachtelt (Kreis?)"));
  const objekt = (pfad: string, id: string): ObjektRoh => {
    const o = modell(pfad).get(id);
    if (!o) throw fehler(tr`3MF: Objekt ${id} fehlt${pfad !== haupt ? ` in ${pfad}` : ""}`);
    return o;
  };
  const umfaenge = new Map<ObjektRoh, Umfang>();
  const umfang = (pfad: string, id: string, tiefe: number): Umfang => {
    if (tiefe > TIEFE_MAX) throw zuTief();
    const o = objekt(pfad, id);
    const gemerkt = umfaenge.get(o);
    if (gemerkt) {
      if (tiefe + gemerkt.hoehe > TIEFE_MAX) throw zuTief();
      return gemerkt;
    }
    const netz = o.mesh && o.mesh.positionen.length ? o.mesh : null;
    const u: Umfang = { teile: netz ? 1 : 0, dreiecke: netz ? dreieckAnzahl(netz) : 0, punkte: netz ? netz.positionen.length / 3 : 0, hoehe: 0, voll: [] };
    for (const c of o.komponenten) {
      const k = umfang(c.pfad, c.id, tiefe + 1);
      u.teile += k.teile;
      u.dreiecke += k.dreiecke;
      u.punkte += k.punkte;
      u.hoehe = Math.max(u.hoehe, k.hoehe + 1);
      if (k.teile) u.voll.push(c);
    }
    umfaenge.set(o, u);
    return u;
  };

  // Objekt mit Komponenten → Liste von Netzen in der Lage m; nur die vollen Komponenten. umfang hat jedes erreichbare
  // Objekt schon gerechnet und die Tiefe geprüft – die eigene Grenze hier ist die zweite Sicherung
  const aufloesen = (pfad: string, id: string, m: Affin, tiefe: number, aus: NetzTeil[]) => {
    if (tiefe > TIEFE_MAX) throw zuTief();
    const o = objekt(pfad, id);
    if (o.mesh && o.mesh.positionen.length) aus.push(teilTransformieren(o.mesh, m));
    for (const c of umfaenge.get(o)?.voll ?? []) aufloesen(c.pfad, c.id, affinMal(c.m, m), tiefe + 1, aus);
  };

  const teile: NetzTeil[] = [];
  const build = erstes(text, /<(?:\w+:)?build\b[^<>]*>/g, /<\/(?:\w+:)?build>/g)?.inhalt ?? "";
  const items = [...build.matchAll(/<(?:\w+:)?item\b([^<>]*)>/g)].map((x) => attributeLesen(x[1]));
  if (!items.length) {
    // Ohne <build> (manche Exporter): jedes Objekt, das keine Komponente eines anderen ist
    const benutzt = new Set([...modell(haupt).values()].flatMap((o) => o.komponenten.filter((c) => c.pfad === haupt).map((c) => c.id)));
    for (const id of modell(haupt).keys()) if (!benutzt.has(id)) items.push({ objectid: id });
  }
  const plan = items.map((it) => {
    const ziel = Object.entries(it).find(([k]) => k === "path" || k.endsWith(":path"))?.[1];
    return { it, pfad: ziel ? ohneSchraeg(ziel) : haupt };
  });
  let teileSumme = 0, dreieckeSumme = 0, punkteSumme = 0;
  for (const { it, pfad } of plan) {
    const u = umfang(pfad, it.objectid, 0);
    teileSumme += u.teile;
    dreieckeSumme += u.dreiecke;
    punkteSumme += u.punkte;
  }
  netzUmfangPruefen(wo, teileSumme, dreieckeSumme, punkteSumme);
  for (const { it, pfad } of plan) {
    const netze: NetzTeil[] = [];
    aufloesen(pfad, it.objectid, transform(it.transform), 0, netze);
    const leer = netze.every((n) => !(n.indizes?.length ?? n.positionen.length));
    if (leer) continue;
    const name = modell(pfad).get(it.objectid)?.name ?? "";
    teile.push(netze.length === 1 ? { ...netze[0], name } : zusammenfassen(netze, name));
  }
  if (!teile.length) throw fehler(tr`„${wo}“ enthält keine Dreiecke`);
  return { teile, mmJeEinheit: mm, einheit: einheitText, warnungen };
}

// ── AMF ──────────────────────────────────────────────────────────────────────────────────────────────────
export function amfLesen(d: Uint8Array, wo = "AMF"): MehrteilErgebnis {
  let text: string;
  if (d[0] === 0x50 && d[1] === 0x4b) {
    // Gezippte AMF: nur die .amf entpacken (sonst die erste Datei darin)
    const zip = zipOeffnen(d, `„${wo}“`);
    const name = zip.namen.find((n) => /\.amf$/i.test(n)) ?? zip.namen.find((n) => !n.endsWith("/"));
    const roh = name === undefined ? undefined : zip.lesen(name);
    if (!roh) throw fehler(tr`„${wo}“: leeres ZIP`);
    text = strFromU8(roh);
  } else text = strFromU8(d);
  const kopf = /<amf\b([^<>]*)>/i.exec(text);
  if (!kopf) throw fehler(`„${wo}“ ist keine AMF-Datei – <amf> fehlt`);
  const einheitText = attributeLesen(kopf[1]).unit ?? "millimeter";
  const mm = XML_EINHEITEN[einheitText.toLowerCase()];
  if (mm === undefined) throw fehler(tr`AMF: unbekannte Einheit „${einheitText}“`);
  const warnungen: string[] = [];
  // Ohne „\s*“ vor dem Wert (es rechnete mit [^<]* um jedes Leerzeichen); Number() übergeht Leerraum ebenso
  const zahlIn = (s: string, tag: string) => {
    const m = new RegExp(`<${tag}>([^<]*)<\\/${tag}>`).exec(s);
    return m ? zahl(m[1], `AMF <${tag}>`) : 0;
  };
  const objekte = new Map<string, NetzTeil>();
  for (const { kopf: o, inhalt } of elemente(text, /<object\b([^<>]*)>/g, /<\/object>/g)) {
    const id = attributeLesen(o[1]).id ?? String(objekte.size);
    const name = /<metadata\s+type="name"\s*>([^<]*)<\/metadata>/.exec(inhalt)?.[1]?.trim() ?? "";
    const pos: number[] = [];
    for (const { inhalt: v } of elemente(inhalt, /<vertex>/g, /<\/vertex>/g)) {
      const c = erstes(v, /<coordinates>/g, /<\/coordinates>/g)?.inhalt ?? "";
      pos.push(zahlIn(c, "x"), zahlIn(c, "y"), zahlIn(c, "z"));
    }
    const n = pos.length / 3;
    const ind: number[] = [];
    for (const { inhalt: t } of elemente(inhalt, /<triangle>/g, /<\/triangle>/g)) {
      const v = [zahlIn(t, "v1"), zahlIn(t, "v2"), zahlIn(t, "v3")];
      if (!v.every((x) => Number.isInteger(x) && x >= 0 && x < n)) throw fehler(tr`AMF: Dreieck mit ungültiger Punktnummer in Objekt ${id}`);
      ind.push(...v);
    }
    if (ind.length) objekte.set(id, { name, positionen: Float32Array.from(pos), indizes: Uint32Array.from(ind) });
  }
  const teile: NetzTeil[] = [];
  const instanzen = [...elemente(text, /<instance\b([^<>]*)>/g, /<\/instance>/g)].map(({ kopf, inhalt }) => [kopf[0], kopf[1], inhalt] as const);
  // Jede Instanz ist eine Kopie ihres Objekts: erst zählen, dann kopieren (Konstellationen in Konstellationen löst der
  // Leser nicht auf – nur Instanzen von Objekten)
  let teileSumme = 0, dreieckeSumme = 0, punkteSumme = 0;
  for (const o of instanzen.length ? instanzen.map((i) => objekte.get(attributeLesen(i[1]).objectid ?? "")) : [...objekte.values()]) {
    if (!o) continue;
    teileSumme++;
    dreieckeSumme += dreieckAnzahl(o);
    punkteSumme += o.positionen.length / 3;
  }
  netzUmfangPruefen(wo, teileSumme, dreieckeSumme, punkteSumme);
  if (instanzen.length) {
    let gedreht = 0;
    for (const i of instanzen) {
      const o = objekte.get(attributeLesen(i[1]).objectid ?? "");
      if (!o) continue;
      if (["rx", "ry", "rz"].some((t) => zahlIn(i[2], t) !== 0)) gedreht++;
      const m: Affin = [1, 0, 0, 0, 1, 0, 0, 0, 1, zahlIn(i[2], "deltax"), zahlIn(i[2], "deltay"), zahlIn(i[2], "deltaz")];
      teile.push(teilTransformieren(o, m));
    }
    if (gedreht) warnungen.push(tr`${gedreht} Instanzen mit Drehung – nur verschoben übernommen`);
  } else teile.push(...objekte.values());
  if (!teile.length) throw fehler(tr`„${wo}“ enthält keine Dreiecke`);
  return { teile, mmJeEinheit: mm, einheit: einheitText, warnungen };
}
