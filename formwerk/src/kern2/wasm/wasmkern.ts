// WASM-Kern für Protokoll v2: replicad/OpenCascade im selben Thread (Node-Tests) oder im Worker (App).
// Übergangslösung bis fwkern (nativ) den Vertrag gleich gut erfüllt – siehe fahrplan.md, Track K.

import {
  cast,
  deserializeShape,
  exportSTEP,
  getOC,
  importSTEP,
  localGC,
  makeBSplineApproximation,
  makeCircle,
  makeCompound,
  makeFace,
  makeLine,
  makePolygon,
  makeThreePointArc,
  makeVertex,
  measureArea,
  measureVolume,
  assembleWire,
  type AnyShape,
  type Edge,
  type Face,
} from "replicad";
import type {
  AnfrageOptionen,
  Anfragen,
  Art,
  BooleanArt,
  Ebene,
  Ergebnisse,
  FlaechenInfo,
  FlaechenTyp,
  Handle,
  Info,
  KantenInfo,
  KantenTyp,
  KernV2,
  Matrix4,
  MessZiel,
  Netz,
  Primitiv,
  Qualitaet,
  Tag,
  TagHistorie,
  Vec3,
} from "../protokoll.ts";
import { DREHEN_ACHSE, DREHEN_MIN_WINKEL, DREHEN_TOLERANZ, KEGEL_MIN_STEIGUNG, KEGEL_NULL, KernFehler, PROTOKOLL_VERSION, VERSATZ_SENKRECHT } from "../protokoll.ts";

// biome-ignore lint: OpenCascade-Objekte sind untypisiert genug, dass `any` hier ehrlicher ist
type OC = any;
type TopoShape = any;

const HASH_MAX = 2147483647;
const unterArt = { flaeche: "TopAbs_FACE", kante: "TopAbs_EDGE" } as const;
type UnterArt = keyof typeof unterArt;

// Index-Karte der Flächen bzw. Kanten eines Shapes → Tag je Index (1-basiert wie in OpenCascade)
interface TagKarte {
  karte: IndexKarte;
  unter: TopoShape[]; // Index-1 → Teilform
  tags: Tag[]; // Index-1 → Tag
}

interface Eintrag {
  form: AnyShape;
  flaeche: TagKarte;
  kante: TagKarte;
  gueltig?: boolean; // BRepCheck-Ergebnis, einmal je Shape (der Analyzer leckt im WASM-Build ~275 KB je Aufruf)
  profilGueltig?: boolean; // drehen: BRepCheck der aus dieser Kurve gebauten Profilfläche, einmal je Kurve
}

const fehler = (code: KernFehler["code"], text: string, details?: Record<string, unknown>) => new KernFehler({ code, text, details });
const tupel = (v: { x: number; y: number; z: number }): Vec3 => [v.x, v.y, v.z];
const pnt = (p: { X(): number; Y(): number; Z(): number }): Vec3 => [p.X(), p.Y(), p.Z()];
const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
};
const kreuz = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const skalar = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function ebenenX(n: Vec3): Vec3 {
  const b: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const d = skalar(b, n);
  return norm([b[0] - n[0] * d, b[1] - n[1] * d, b[2] - n[2] * d]);
}

const istVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

// ── drehen: Achs- und Profilprüfung (wie fwkern, native/src/fwkern/geometry.cpp) ────────────────────────────────
// Strecke in der Profilebene: [s0, h0, s1, h1] mit s = Abstand von der Achse (mit Vorzeichen), h = Höhe längs der Achse
type Strecke = [number, number, number, number];
interface AchsBereich {
  min: number; // kleinstes und größtes s längs der Kante
  max: number;
  unsicher: boolean; // Lage zur Achse nicht sicher entschieden → Ergebnis prüfen (siehe achsAbstand)
  strecke?: Strecke; // nur bei Strecken
  kegelschnitt?: boolean; // Kreis oder Ellipse
}
// Näher an der Achse gilt eine nur abgetastete Kurve (weder Strecke, Kegelschnitt noch B-Spline/Bézier) als unsicher
const DREH_NAEHE = 1e-3;

// Liegt alles der Form in Solids (keine Fläche außerhalb eines Solids, keine Kante außerhalb einer Fläche, kein Punkt
// außerhalb einer Kante)?
function allesInSolids(oc: OC, form: TopoShape): boolean {
  const T = oc.TopAbs_ShapeEnum;
  for (const [art, ausser] of [[T.TopAbs_FACE, T.TopAbs_SOLID], [T.TopAbs_EDGE, T.TopAbs_FACE], [T.TopAbs_VERTEX, T.TopAbs_EDGE]]) {
    const ex = new oc.TopExp_Explorer(form, art, ausser);
    const frei = ex.More() as boolean;
    ex.delete();
    if (frei) return false;
  }
  return true;
}

function drahtZahl(oc: OC, flaeche: TopoShape): number {
  const ex = new oc.TopExp_Explorer(flaeche, oc.TopAbs_ShapeEnum.TopAbs_WIRE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  let n = 0;
  for (; ex.More(); ex.Next()) n++;
  ex.delete();
  return n;
}

// Überschneidet sich ein geschlossener Streckenzug selbst? Jede Ecke darf genau zwei Strecken gehören (sonst berührt
// sich der Zug dort), Strecken treffen sich nur in gemeinsamen Ecken; jede andere Berührung bis DREHEN_ACHSE zählt,
// auch ein Zurücklaufen auf derselben Geraden. Exakt bis auf diese Toleranz, ohne OCCT.
function streckenUeberschneiden(st: Strecke[]): boolean {
  const T = DREHEN_ACHSE;
  const ecken = st.flatMap(([s0, h0, s1, h1]) => [[s0, h0], [s1, h1]]);
  for (const [s, h] of ecken) if (ecken.filter(([s2, h2]) => Math.hypot(s - s2, h - h2) <= T).length > 2) return true;
  const aufStrecke = (s: number, h: number, [a0, b0, a1, b1]: Strecke) => {
    const vs = a1 - a0, vh = b1 - b0, l2 = vs * vs + vh * vh;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((s - a0) * vs + (h - b0) * vh) / l2)) : 0;
    return Math.hypot(s - a0 - t * vs, h - b0 - t * vh) <= T;
  };
  const eckeVon = (s: number, h: number, [a0, b0, a1, b1]: Strecke) => Math.hypot(s - a0, h - b0) <= T || Math.hypot(s - a1, h - b1) <= T;
  const kreuz2 = (x0: number, y0: number, x1: number, y1: number) => x0 * y1 - y0 * x1;
  const seiten = (o1: number, o2: number) => (o1 < 0 && o2 > 0) || (o1 > 0 && o2 < 0);
  for (let i = 0; i < st.length; i++)
    for (let j = i + 1; j < st.length; j++) {
      const p = st[i], q = st[j];
      for (const [x, y, z] of [[p[0], p[1], q], [p[2], p[3], q], [q[0], q[1], p], [q[2], q[3], p]] as [number, number, Strecke][])
        if (aufStrecke(x, y, z) && !eckeVon(x, y, z)) return true;
      // Nachbarn (gemeinsame Ecke) treffen sich als Strecken nur dort – ein Zurücklaufen fängt schon aufStrecke. Der
      // Vorzeichentest würde an der Ecke Rundungsrauschen werten (8,399999999999999 gegen 8,4 → Scheinschnitt).
      if (eckeVon(p[0], p[1], q) || eckeVon(p[2], p[3], q)) continue;
      const o1 = kreuz2(p[2] - p[0], p[3] - p[1], q[0] - p[0], q[1] - p[1]), o2 = kreuz2(p[2] - p[0], p[3] - p[1], q[2] - p[0], q[3] - p[1]);
      const o3 = kreuz2(q[2] - q[0], q[3] - q[1], p[0] - q[0], p[1] - q[1]), o4 = kreuz2(q[2] - q[0], q[3] - q[1], p[2] - q[0], p[3] - q[1]);
      if (seiten(o1, o2) && seiten(o3, o4)) return true;
    }
  return false;
}

// Prüfregeln für „kegel“ wie im Vertrag (protokoll.ts) und in fwkern – Reihenfolge gleich, damit beide Kerne
// dieselbe Meldung geben. Liefert die bereinigten Radien und die normierte Achse.
function kegelPruefen(def: Extract<Primitiv, { art: "kegel" }>): { r1: number; r2: number; h: number; a: Vec3 } {
  const { radius1, radius2, hoehe } = def;
  if (![radius1, radius2, hoehe].every(Number.isFinite) || !istVec3(def.basis) || !istVec3(def.achse))
    throw fehler("ungueltige_eingabe", "Kegel: Basis, Achse, Radien und Höhe müssen endliche Zahlen sein");
  if (radius1 < 0 || radius2 < 0) throw fehler("ungueltige_eingabe", "Kegel: Radien dürfen nicht negativ sein");
  const r1 = radius1 < KEGEL_NULL ? 0 : radius1, r2 = radius2 < KEGEL_NULL ? 0 : radius2;
  if (r1 === 0 && r2 === 0) throw fehler("ungueltige_eingabe", "Kegel: Mindestens ein Radius muss größer als 0 sein");
  if (!(hoehe > 0) || hoehe < KEGEL_MIN_STEIGUNG * Math.max(Math.abs(r1 - r2), 1))
    throw fehler("ungueltige_eingabe", "Kegel: Die Höhe muss größer als 0 sein und mindestens 0,1 % des Radiusunterschieds betragen");
  if (Math.hypot(...def.achse) < 1e-10) throw fehler("ungueltige_eingabe", "Die Achse darf nicht 0 sein"); // wie fwkern
  const a = norm(def.achse);
  if (Math.abs(r1 - r2) < KEGEL_MIN_STEIGUNG * Math.max(hoehe, 1))
    throw fehler("ungueltige_eingabe", "Kegel: Die Radien sind (fast) gleich – dafür gibt es den Zylinder");
  return { r1, r2, h: hoehe, a };
}

// Liste → Array; gibt die Liste frei (Modified/Generated liefern im WASM-Build Kopien).
// Die Elemente gehören danach dem Aufrufer und müssen von ihm freigegeben werden.
function listeZuArray(oc: OC, liste: TopoShape): TopoShape[] {
  const aus: TopoShape[] = [];
  const kopie = new oc.NCollection_List_TopoDS_Shape(liste);
  while (!kopie.IsEmpty()) {
    aus.push(kopie.First());
    kopie.RemoveFirst();
  }
  kopie.delete();
  liste.delete();
  return aus;
}

function arrayZuListe(oc: OC, formen: TopoShape[]): TopoShape {
  const l = new oc.NCollection_List_TopoDS_Shape();
  for (const f of formen) l.Append(f);
  return l;
}

// BRepCheck_Analyzer gibt im WASM-Build bei delete() seine Ergebniskarte nicht frei – je geprüftem Körper blieben bis
// zu ~350 KB im Heap (Restpunkt 0.8 Bajonett, allokator-genau gemessen; wie BRepAlgoAPI ohne Clear(), siehe boolesch).
// Init auf einen einzelnen Punkt leert die Karte vorher; IsValid muss schon gelesen sein. Löschen bleibt beim Aufrufer.
function analyseLeeren(oc: OC, a: { Init(s: TopoShape, geometrie: boolean): void }): void {
  const p = new oc.gp_Pnt(0, 0, 0), bau = new oc.BRepBuilderAPI_MakeVertex(p), punkt = bau.Vertex();
  a.Init(punkt, false);
  punkt.delete();
  bau.delete();
  p.delete();
}

// Ersatz für TopTools_IndexedMapOfShape (im WASM-Build nicht konstruierbar): Hash + IsSame,
// also dieselbe Gleichheit wie OpenCascades ShapeMapHasher (TShape + Lage, Orientierung egal)
class IndexKarte {
  private eimer = new Map<number, { s: TopoShape; i: number }[]>();
  private anzahl = 0;
  private oc: OC;
  constructor(oc: OC) {
    this.oc = oc;
  }
  private hash(s: TopoShape): number {
    return this.oc.ReplicadShapeHasher.HashCode(s, HASH_MAX);
  }
  Add(s: TopoShape): number {
    const i = this.FindIndex(s);
    if (i > 0) return i;
    const h = this.hash(s);
    const liste = this.eimer.get(h) ?? [];
    liste.push({ s, i: ++this.anzahl });
    this.eimer.set(h, liste);
    return this.anzahl;
  }
  FindIndex(s: TopoShape): number {
    for (const e of this.eimer.get(this.hash(s)) ?? []) if (e.s.IsSame(s)) return e.i;
    return 0;
  }
  delete() {
    this.eimer.clear();
  }
}

function karteBauen(oc: OC, form: TopoShape, art: UnterArt): { karte: IndexKarte; unter: TopoShape[] } {
  const karte = new IndexKarte(oc);
  const unter: TopoShape[] = [];
  const ex = new oc.TopExp_Explorer(form, oc.TopAbs_ShapeEnum[unterArt[art]], oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  for (; ex.More(); ex.Next()) {
    const s = ex.Value();
    const i = karte.Add(s);
    if (i > unter.length) unter.push(s);
    else s.delete(); // dieselbe Teilform noch einmal (geteilte Kante) – Hülle gleich wieder frei
  }
  ex.delete();
  return { karte, unter };
}

// Historie-Quelle: alles, was Modified/Generated kennt (BRepAlgoAPI_*, BRepFilletAPI_*, Prism, Transform); IsDeleted
// fragt mitHistorie nicht (siehe dort)
interface Historie {
  Modified(s: TopoShape): TopoShape;
  Generated(s: TopoShape): TopoShape;
}

export class WasmKern implements KernV2 {
  private naechsterHandle = 1;
  private naechsterTag = 1;
  private eintraege = new Map<Handle, Eintrag>();

  private get oc(): OC {
    return getOC();
  }

  async anfrage<A extends Art>(art: A, daten: Anfragen[A], optionen?: AnfrageOptionen): Promise<Ergebnisse[A]> {
    const abgebrochen = () => fehler("abgebrochen", "Die Anfrage wurde abgebrochen");
    if (optionen?.signal?.aborted) throw abgebrochen();
    const ersterNeuer = this.naechsterHandle;
    try {
      const f = (this as unknown as Record<string, (d: unknown) => unknown>)[`op_${art}`];
      if (!f) throw fehler("nicht_unterstuetzt", `Unbekannte Anfrage „${art}“`);
      const r = (await f.call(this, daten)) as Ergebnisse[A];
      // Im selben Thread lässt sich OpenCascade nicht unterbrechen: das Ergebnis wird verworfen
      if (optionen?.signal?.aborted) {
        this.verwerfenAb(ersterNeuer);
        throw abgebrochen();
      }
      optionen?.onFortschritt?.(1);
      return r;
    } catch (e) {
      if (e instanceof KernFehler) throw e;
      const text = e instanceof Error ? e.message : typeof e === "number" ? `OpenCascade-Ausnahme ${e}` : String(e);
      throw fehler("geometrie_fehlgeschlagen", `OpenCascade konnte das nicht berechnen (${text})`);
    }
  }

  // Der Worker verwirft spät abgebrochene Ergebnisse vor der nächsten Anfrage. Neue Handles liegen immer ab dem Zähler
  // (auch `lesen {handle}` darf nur dort ablegen), [erster, ende) umfasst also genau, was dazwischen entstand. Der
  // Bereich kann nach einem K6-Anker groß sein – dann über die vorhandenen Einträge statt über alle Nummern.
  checkpoint(): number { return this.naechsterHandle; }
  verwerfenAb(erster: number, ende = this.naechsterHandle): void {
    if (ende - erster <= this.eintraege.size) for (let h = erster; h < ende; h++) this.freigeben(h);
    else for (const h of [...this.eintraege.keys()]) if (h >= erster && h < ende) this.freigeben(h);
  }
  // K6: Größe des WASM-Speichers in Bytes (wächst nur; der Worker legt sie jeder Antwort bei)
  heap(): number | undefined {
    return (this.oc as { wasmMemory?: WebAssembly.Memory }).wasmMemory?.buffer.byteLength;
  }
  op_sichern({ handles }: Anfragen["sichern"]): Ergebnisse["sichern"] {
    for (const h of handles) this.eintrag(h);
    return { gesichert: new Set(handles).size };
  }

  // K0: erst alles prüfen, dann löschen – eine halb ausgeführte Freigabe gäbe es sonst bei falscher Eingabe.
  // Unbekannte Handles sind kein Fehler (idempotent): Verdrängen und Esc dürfen sich überholen.
  op_freigeben({ handles }: Anfragen["freigeben"]): Ergebnisse["freigeben"] {
    if (!Array.isArray(handles) || !handles.every((h) => Number.isInteger(h) && h >= 1 && h <= 0xffffffff))
      throw fehler("ungueltige_eingabe", "freigeben erwartet eine Liste von Handles (positive ganze Zahlen).");
    let freigegeben = 0;
    for (const h of new Set(handles)) if (this.freigeben(h)) freigegeben++;
    return { freigegeben, verbleibend: this.eintraege.size };
  }

  // ── Handle- und Tag-Verwaltung ───────────────────────────────────────────
  private eintrag(h: Handle): Eintrag {
    const e = this.eintraege.get(h);
    if (!e) throw fehler("nicht_gefunden", `Handle ${h} ist unbekannt oder freigegeben`, { handle: h });
    return e;
  }

  private neuerTag(): Tag {
    return this.naechsterTag++;
  }

  // `nummer` (K6, lesen {handle}): nur ab dem Zähler, geprüft in op_lesen
  private ablegen(form: AnyShape, flaeche: TagKarte, kante: TagKarte, nummer?: Handle): Handle {
    const h = nummer ?? this.naechsterHandle;
    this.naechsterHandle = Math.max(this.naechsterHandle, h + 1);
    this.eintraege.set(h, { form, flaeche, kante });
    return h;
  }

  // Handle samt OpenCascade-Objekten freigeben (Aufräumen, verworfene Zwischenstände, ungültige Ergebnisse)
  private freigeben(h: Handle): boolean {
    const e = this.eintraege.get(h);
    if (!e) return false;
    for (const art of ["flaeche", "kante"] as const) {
      e[art].karte.delete();
      for (const s of e[art].unter) s.delete();
    }
    e.form.delete();
    this.eintraege.delete(h);
    return true;
  }

  // Neues Shape ohne Vorgeschichte: frische Tags – außer für Teilformen, die `erbe` schon kennt
  // (z. B. die Kanten einer Fläche, die aus einer getaggten Kurve gebaut wurde)
  // `ohneTags` (lesen): Platzhalter 0 statt frischer Tags – der Aufrufer vergibt sie selbst, und der Tag-Zähler
  // läuft nicht für Tags hoch, die gleich wieder ersetzt werden.
  private neu(form: AnyShape, erbe?: Eintrag, o: { nummer?: Handle; ohneTags?: boolean } = {}): Handle {
    const karten = (["flaeche", "kante"] as const).map((art) => {
      const { karte, unter } = karteBauen(this.oc, form.wrapped, art);
      const tags = unter.map((s) => {
        if (o.ohneTags) return 0;
        const i = erbe ? erbe[art].karte.FindIndex(s) : 0;
        return i > 0 ? erbe![art].tags[i - 1] : this.neuerTag();
      });
      return { karte, unter, tags };
    });
    return this.ablegen(form, karten[0], karten[1], o.nummer);
  }

  // Ergebnis einer Operation: Tags über die Historie von den Eingaben übernehmen.
  // - unverändert/geändert: das erste Stück behält den Tag, weitere Stücke (Teilung) bekommen neue
  // - unverändert heißt: die Teilform steht selbst im Ergebnis – gefragt wird das Ergebnis, nicht IsDeleted. Im WASM-Build
  //   melden BRepFilletAPI_MakeFillet/MakeChamfer jede nicht berührte Teilform als gelöscht, obwohl sie im Ergebnis steht
  //   (1.1, gefunden an Punktmaßen: nach jeder Rundung verlor jede ferne Kante ihren Tag); fwkern fragt ebenso das Ergebnis
  // - ein Tag wird im Ergebnis nie zweimal vergeben (zwei Eingaben mit gleichen Tags → die zweite neu)
  // - `neueLinien`: jede Teilform bekommt einen neuen Tag, die Abbildung alt → neu steht in der Historie (einbacken)
  private mitHistorie(form: AnyShape, h: Historie, eingaben: Eintrag[], neueLinien = false): { handle: Handle; historie: TagHistorie } {
    const oc = this.oc;
    const abbildung = new Map<Tag, Tag[]>();
    const erzeugtAus = new Map<Tag, Tag[]>();
    const vergeben = new Set<Tag>(); // Flächen und Kanten teilen sich den Zahlenraum
    const karten = {} as Record<UnterArt, TagKarte>;
    for (const art of ["flaeche", "kante"] as const) {
      const { karte, unter } = karteBauen(oc, form.wrapped, art);
      const tags: Tag[] = unter.map(() => 0);
      const setze = (s: TopoShape, quelle: Tag, ziel: Tag[]) => {
        const i = karte.FindIndex(s);
        if (i <= 0) return;
        if (!tags[i - 1]) {
          tags[i - 1] = ziel.length === 0 && !neueLinien && !vergeben.has(quelle) ? quelle : this.neuerTag();
          vergeben.add(tags[i - 1]);
        }
        ziel.push(tags[i - 1]);
      };
      for (const e of eingaben) {
        e[art].unter.forEach((s, j) => {
          const t = e[art].tags[j];
          const ziel: Tag[] = [];
          const geaendert = listeZuArray(oc, h.Modified(s));
          if (geaendert.length > 0) for (const m of geaendert) setze(m, t, ziel);
          else setze(s, t, ziel); // steht s nicht im Ergebnis, setzt setze nichts: gelöscht
          for (const m of geaendert) m.delete();
          abbildung.set(t, [...new Set([...(abbildung.get(t) ?? []), ...ziel])]);
        });
      }
      // Aus Kanten oder Flächen erzeugte Teilformen (Rundungsflächen, Mantelflächen) bekommen neue Tags
      for (const e of eingaben)
        for (const quelleArt of ["kante", "flaeche"] as const)
          e[quelleArt].unter.forEach((s, j) => {
            const erzeugt = listeZuArray(oc, h.Generated(s));
            for (const g of erzeugt) {
              const i = karte.FindIndex(g);
              if (i <= 0) continue;
              if (!tags[i - 1]) {
                tags[i - 1] = this.neuerTag();
                vergeben.add(tags[i - 1]);
              }
              const liste = erzeugtAus.get(tags[i - 1]) ?? [];
              if (!liste.includes(e[quelleArt].tags[j])) liste.push(e[quelleArt].tags[j]);
              erzeugtAus.set(tags[i - 1], liste);
            }
            for (const g of erzeugt) g.delete();
          });
      for (let i = 0; i < tags.length; i++) if (!tags[i]) tags[i] = this.neuerTag();
      karten[art] = { karte, unter, tags };
    }
    const handle = this.ablegen(form, karten.flaeche, karten.kante);
    return { handle, historie: { abbildung: [...abbildung], erzeugtAus: [...erzeugtAus] } };
  }

  private teilform(e: Eintrag, tag: Tag): { art: UnterArt; s: TopoShape } {
    for (const art of ["flaeche", "kante"] as const) {
      const i = e[art].tags.indexOf(tag);
      if (i >= 0) return { art, s: e[art].unter[i] };
    }
    throw fehler("nicht_gefunden", `Tag ${tag} gibt es an diesem Shape nicht`, { tag });
  }

  // ── Anfragen ───────────────────────────────────────────────────────────
  op_status(): Ergebnisse["status"] {
    return {
      kern: "wasm", version: "replicad-opencascadejs", protokoll: PROTOKOLL_VERSION, handles: this.eintraege.size,
      heap: this.heap(), zaehler: { handle: this.naechsterHandle, tag: this.naechsterTag },
    };
  }

  // K6: der neue Worker setzt die Nummern des alten fort – nur heben, nie senken (Nummern kämen sonst zweimal vor)
  op_zaehler({ handle, tag }: Anfragen["zaehler"]): Ergebnisse["zaehler"] {
    const gueltig = (x: unknown) => x === undefined || (Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 0xffffffff);
    if (!gueltig(handle) || !gueltig(tag))
      throw fehler("ungueltige_eingabe", "zaehler: handle und tag müssen positive ganze Zahlen sein", { handle, tag });
    if (handle !== undefined) this.naechsterHandle = Math.max(this.naechsterHandle, handle);
    if (tag !== undefined) this.naechsterTag = Math.max(this.naechsterTag, tag);
    return { handle: this.naechsterHandle, tag: this.naechsterTag };
  }

  op_primitiv({ def }: Anfragen["primitiv"]): Ergebnisse["primitiv"] {
    const oc = this.oc;
    const [r, gc] = localGC();
    try {
      let form: AnyShape;
      if (def.art === "quader") {
        if (def.groesse.some((g) => !(g > 0))) throw fehler("ungueltige_eingabe", "Alle Kantenlängen müssen größer als 0 sein");
        const [x, y, z] = def.ecke, [a, b, c] = def.groesse;
        form = cast(r(new oc.BRepPrimAPI_MakeBox(r(new oc.gp_Pnt(x, y, z)), r(new oc.gp_Pnt(x + a, y + b, z + c)))).Solid());
      } else if (def.art === "zylinder") {
        if (!(def.radius > 0 && def.hoehe > 0)) throw fehler("ungueltige_eingabe", "Radius und Höhe müssen größer als 0 sein");
        if (norm(def.achse)[0] === 0 && norm(def.achse)[1] === 0 && norm(def.achse)[2] === 0) throw fehler("ungueltige_eingabe", "Die Achse darf nicht 0 sein");
        const ax = r(new oc.gp_Ax2(r(new oc.gp_Pnt(...def.basis)), r(new oc.gp_Dir(...norm(def.achse)))));
        form = cast(r(new oc.BRepPrimAPI_MakeCylinder(ax, def.radius, def.hoehe)).Solid());
      } else if (def.art === "kugel") {
        if (!(def.radius > 0)) throw fehler("ungueltige_eingabe", "Der Radius muss größer als 0 sein");
        form = cast(r(new oc.BRepPrimAPI_MakeSphere(r(new oc.gp_Pnt(...def.mitte)), def.radius)).Solid());
      } else if (def.art === "kegel") {
        // BRepPrimAPI_MakeCone ist im WASM-Build nicht gebunden (wie gp_Cone): Profil in der Achsebene um die
        // Achse drehen. MakeRevol macht aus der schrägen Profilkante eine echte Geom_ConicalSurface (kein B-Spline
        // wie beim Loft), aus den Querkanten ebene Kreisflächen. Ein Radius 0 lässt seine Ecke weg (Spitze).
        const { r1, r2, h, a } = kegelPruefen(def);
        const x = ebenenX(a), b = def.basis;
        const o: Vec3 = [b[0] + a[0] * h, b[1] + a[1] * h, b[2] + a[2] * h];
        const aussen = (p: Vec3, radius: number): Vec3 => [p[0] + x[0] * radius, p[1] + x[1] * radius, p[2] + x[2] * radius];
        const punkte: Vec3[] = [b, ...(r1 > 0 ? [aussen(b, r1)] : []), ...(r2 > 0 ? [aussen(o, r2)] : []), o];
        // Gemeinsame Ecken statt Punktpaaren: der Draht ist so ohne Toleranz-Verschmelzen geschlossen.
        // makePolygon von replicad ginge auch, ließe aber seine Zwischenkanten bis zum JS-GC im WASM-Speicher.
        const ecken = punkte.map((p) => r(r(new oc.BRepBuilderAPI_MakeVertex(r(new oc.gp_Pnt(...p)))).Vertex()));
        const draht = r(new oc.BRepBuilderAPI_MakeWire());
        ecken.forEach((e, i) => draht.Add(r(r(new oc.BRepBuilderAPI_MakeEdge(e, ecken[(i + 1) % ecken.length])).Edge())));
        const profil = r(new oc.BRepBuilderAPI_MakeFace(r(draht.Wire()), true));
        if (!profil.IsDone()) throw fehler("geometrie_fehlgeschlagen", "Das Kegelprofil ließ sich nicht bauen");
        // Speicher: ein Kegel lässt im WASM-Heap ~10 KB zurück, ein Zylinder ~5 KB (Allokator-genau gemessen,
        // vertrag-test „Speicher je Kegel“). Die Differenz bleibt in OCCT (Profil-Builder + MakeRevol), mit und
        // ohne delete() gleich – hier ist nichts freizugeben. Darum Kegel-Werkzeuge nicht je Vorschaubild neu
        // bauen, sondern im Werkzeug-Cache halten. MakeRevolution wäre kein Ersatz: es baut eine
        // REVOLUTION_SURFACE, der Flächentyp „kegel“ ginge verloren.
        const achse = r(new oc.gp_Ax1(r(new oc.gp_Pnt(...b)), r(new oc.gp_Dir(...a))));
        const dreh = r(new oc.BRepPrimAPI_MakeRevol(r(profil.Face()), achse, 2 * Math.PI, false));
        if (!dreh.IsDone()) throw fehler("geometrie_fehlgeschlagen", "Der Kegel ließ sich nicht drehen");
        form = cast(r(dreh.Shape())); // cast legt eine eigene Hülle an – das Original gehört in den GC
      } else throw fehler("ungueltige_eingabe", `Unbekannter Grundkörper „${(def as { art: string }).art}“`);
      return { koerper: this.neu(form) };
    } finally {
      gc();
    }
  }

  op_kurve({ def }: Anfragen["kurve"]): Ergebnisse["kurve"] {
    let form: AnyShape;
    switch (def.art) {
      case "linie":
        form = makeLine(def.a, def.b);
        break;
      case "polylinie": {
        const p = def.geschlossen ? [...def.punkte, def.punkte[0]] : def.punkte;
        if (p.length < 2) throw fehler("ungueltige_eingabe", "Eine Polylinie braucht mindestens zwei Punkte");
        const kanten: Edge[] = [];
        for (let i = 0; i + 1 < p.length; i++) kanten.push(makeLine(p[i], p[i + 1]));
        form = assembleWire(kanten);
        break;
      }
      case "kreis":
        if (!(def.radius > 0)) throw fehler("ungueltige_eingabe", "Der Radius muss größer als 0 sein");
        form = makeCircle(def.radius, def.mitte, norm(def.normale));
        break;
      case "bogen3":
        form = makeThreePointArc(def.a, def.m, def.b);
        break;
      case "spline":
        if (def.punkte.length < 2) throw fehler("ungueltige_eingabe", "Ein Spline braucht mindestens zwei Punkte");
        form = makeBSplineApproximation(def.punkte, { tolerance: 1e-4, smoothing: null, degMax: 5, degMin: 3 } as never);
        break;
    }
    return { kurve: this.neu(form) };
  }

  // Plasticity-Prinzip: alle Kurven einer Ebene zerlegen eine große Fläche; die Innenstücke sind die Regionen
  op_regionen({ ebene, kurven }: Anfragen["regionen"]): Ergebnisse["regionen"] {
    const oc = this.oc;
    if (kurven.length === 0) return { regionen: [] };
    const n = norm(ebene.normale), x = norm(ebene.xRichtung), y = kreuz(n, x), o = ebene.ursprung;
    const lokal = (p: Vec3): [number, number] => [skalar([p[0] - o[0], p[1] - o[1], p[2] - o[2]], x), skalar([p[0] - o[0], p[1] - o[1], p[2] - o[2]], y)];
    const welt = (u: number, v: number): Vec3 => [o[0] + x[0] * u + y[0] * v, o[1] + x[1] * u + y[1] * v, o[2] + x[2] * u + y[2] * v];

    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
    const werkzeuge: TopoShape[] = [];
    for (const h of kurven) {
      const e = this.eintrag(h);
      werkzeuge.push(e.form.wrapped);
      const [a, b] = e.form.boundingBox.bounds;
      for (const ecke of [[a[0], a[1], a[2]], [b[0], b[1], b[2]], [a[0], b[1], a[2]], [b[0], a[1], b[2]], [a[0], a[1], b[2]], [b[0], b[1], a[2]], [a[0], b[1], b[2]], [b[0], a[1], a[2]]] as Vec3[]) {
        const [u, v] = lokal(ecke);
        minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
      }
    }
    const rand = Math.max(maxU - minU, maxV - minV, 1) * 0.5 + 1;
    const [u0, v0, u1, v1] = [minU - rand, minV - rand, maxU + rand, maxV + rand];
    const gross = makePolygon([welt(u0, v0), welt(u1, v0), welt(u1, v1), welt(u0, v1)]);

    const [r, gc] = localGC();
    // Clear() vor dem Löschen: im WASM-Build gibt delete() die Daten des Algorithmus (PaveFiller, DS, Historie) nicht
    // frei – je Aufruf blieben ~220 KB im Heap (Splitter) bzw. ~256 KB je Boolean (gemessen allokator-genau, Restpunkt
    // 0.8 Bajonett: ~5 MB je Vorschau). Clear() räumt sie; Ergebnis-Shapes sind eigene Kopien und bleiben gültig.
    const teiler = r(new oc.BRepAlgoAPI_Splitter());
    try {
    teiler.SetArguments(r(arrayZuListe(oc, [gross.wrapped])));
    teiler.SetTools(r(arrayZuListe(oc, werkzeuge)));
    teiler.SetFuzzyValue(1e-6);
    teiler.Build(r(new oc.Message_ProgressRange()));
    if (teiler.HasErrors()) throw fehler("geometrie_fehlgeschlagen", "Die Kurven ließen sich nicht in Bereiche zerlegen");
    const ergebnis = cast(teiler.Shape());
    const aufRand = (p: Vec3) => {
      const [u, v] = lokal(p);
      const eps = 1e-6 * rand;
      return Math.abs(u - u0) < eps || Math.abs(u - u1) < eps || Math.abs(v - v0) < eps || Math.abs(v - v1) < eps;
    };
    const regionen: Handle[] = [];
    for (const f of (ergebnis as unknown as { faces: Face[] }).faces) {
      const aussen = f.edges.some((k) => aufRand(tupel(k.startPoint)) && aufRand(tupel(k.endPoint)) && aufRand(tupel(k.pointAt(0.5))));
      if (!aussen) regionen.push(this.neu(cast(oc.TopoDS.Face(f.wrapped)) as AnyShape));
    }
    gross.delete();
    return { regionen };
    } finally {
      teiler.Clear();
      gc();
    }
  }

  private boolesch(art: BooleanArt, ziel: Eintrag, werkzeuge: Eintrag[]) {
    const oc = this.oc;
    const [r, gc] = localGC();
    const op = r(art === "vereinen" ? new oc.BRepAlgoAPI_Fuse() : art === "abziehen" ? new oc.BRepAlgoAPI_Cut() : new oc.BRepAlgoAPI_Common());
    try {
      op.SetArguments(r(arrayZuListe(oc, [ziel.form.wrapped])));
      op.SetTools(r(arrayZuListe(oc, werkzeuge.map((w) => w.form.wrapped))));
      op.SetToFillHistory(true);
      op.SetNonDestructive(true);
      op.SetFuzzyValue(1e-5);
      op.Build(r(new oc.Message_ProgressRange()));
      if (op.HasErrors()) throw fehler("geometrie_fehlgeschlagen", "Die Boolesche Operation ist fehlgeschlagen");
      op.SimplifyResult(true, true, 1e-3); // koplanare Flächen vereinen, Historie bleibt gültig
      const erg = this.mitHistorie(cast(op.Shape()), op, [ziel, ...werkzeuge]);
      this.pruefen(erg.handle);
      return erg;
    } finally {
      op.Clear(); // siehe op_regionen: sonst bleiben ~256 KB je Boolean im WASM-Heap
      gc();
    }
  }

  private gueltig(e: Eintrag): boolean {
    if (e.gueltig === undefined) {
      const a = new this.oc.BRepCheck_Analyzer(e.form.wrapped, true);
      e.gueltig = a.IsValid() as boolean;
      analyseLeeren(this.oc, a);
      a.delete();
    }
    return e.gueltig;
  }

  private pruefen(h: Handle) {
    if (!this.gueltig(this.eintrag(h))) {
      this.freigeben(h);
      throw fehler("geometrie_fehlgeschlagen", "Das Ergebnis ist kein gültiger Körper");
    }
  }

  op_boolean({ art, ziel, werkzeuge }: Anfragen["boolean"]): Ergebnisse["boolean"] {
    if (werkzeuge.length === 0) throw fehler("ungueltige_eingabe", "Es fehlt mindestens ein Werkzeug-Körper");
    const r = this.boolesch(art, this.eintrag(ziel), werkzeuge.map((w) => this.eintrag(w)));
    return { koerper: r.handle, historie: r.historie };
  }

  op_hochziehen({ profil, hoehe, richtung, boolean }: Anfragen["hochziehen"]): Ergebnisse["hochziehen"] {
    const oc = this.oc;
    if (!Number.isFinite(hoehe) || Math.abs(hoehe) < 1e-6) throw fehler("ungueltige_eingabe", "Die Höhe darf nicht 0 sein");
    const e = this.eintrag(profil);
    if (boolean) this.eintrag(boolean.ziel); // unbekanntes Ziel früh melden, bevor etwas entsteht
    const [r, gc] = localGC();
    const zwischen: Handle[] = [];
    try {
      let quelle = e;
      if (e.form.wrapped.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_WIRE) {
        // Die Fläche teilt sich die Kanten mit der Kurve – deren Tags gehen auf die Fläche über
        const h = this.neu(makeFace(e.form as never), e);
        zwischen.push(h);
        quelle = this.eintrag(h);
      }
      if (quelle.form.wrapped.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_FACE) throw fehler("ungueltige_eingabe", "Hochziehen braucht eine Fläche, Region oder geschlossene Kurve");
      const f = quelle.form as Face;
      const n = richtung ? norm(richtung) : norm(tupel(f.normalAt()));
      if (n.every((v) => v === 0)) throw fehler("ungueltige_eingabe", "Die Richtung darf nicht 0 sein");
      const prisma = r(new oc.BRepPrimAPI_MakePrism(f.wrapped, r(new oc.gp_Vec(n[0] * hoehe, n[1] * hoehe, n[2] * hoehe)), false, true));
      if (!prisma.IsDone()) throw fehler("geometrie_fehlgeschlagen", "Hochziehen ist fehlgeschlagen");
      const koerper = this.mitHistorie(cast(prisma.Shape()), prisma, [quelle]);
      if (!boolean) return { koerper: koerper.handle, historie: koerper.historie };
      zwischen.push(koerper.handle);
      const b = this.boolesch(boolean.art, this.eintrag(boolean.ziel), [this.eintrag(koerper.handle)]);
      // Mantelflächen behalten ihre Herkunft (Profilkanten) über beide Schritte
      return { koerper: b.handle, historie: verketten(koerper.historie, b.historie) };
    } finally {
      for (const h of zwischen) this.freigeben(h);
      gc();
    }
  }

  // K1: Prüfreihenfolge, Grenzen und Meldungen wie fwkern (native/src/fwkern/geometry.cpp), damit beide Kerne
  // dieselben Profile ablehnen. BRepCheck auf dem Ergebnis nur, wenn die Achsprüfung unsicher blieb (selten, siehe
  // achsAbstand): jeder Analyzer auf einem Körper lässt im WASM-Heap ~275 KB zurück (Drehknopf-Vorschauen).
  op_drehen({ profil, achse, winkel = 360, start = 0 }: Anfragen["drehen"]): Ergebnisse["drehen"] {
    const oc = this.oc;
    if (!Number.isFinite(winkel) || !Number.isFinite(start) || winkel < DREHEN_MIN_WINKEL || winkel > 360 + 1e-9)
      throw fehler("ungueltige_eingabe", "Der Drehwinkel muss zwischen 0,001° und 360° liegen.");
    const voll = Math.abs(winkel - 360) <= 1e-9;
    if (!achse || !istVec3(achse.punkt) || !istVec3(achse.richtung)) throw fehler("ungueltige_eingabe", "Die Drehachse braucht Punkt und Richtung aus je drei endlichen Zahlen.");
    if (Math.hypot(...achse.richtung) < 1e-10) throw fehler("ungueltige_eingabe", "Die Richtung darf kein Nullvektor sein.");
    const a = achse.punkt, d = norm(achse.richtung);
    const e = this.eintrag(profil);
    const T = oc.TopAbs_ShapeEnum;
    const [r, gc] = localGC();
    try {
      // Fläche bauen, die die Original-Kanten teilt: so findet die Historie die Kanten-Tags der Kurve. Quelle der
      // Historie bleibt der Eintrag selbst – ein Zwischen-Handle für die Fläche brächte nur einen Tag, den außen
      // niemand kennt (fwkern macht es ebenso).
      const typ = e.form.wrapped.ShapeType();
      let flaeche: TopoShape;
      if (typ === T.TopAbs_FACE) flaeche = r(oc.TopoDS.Face(e.form.wrapped));
      else if ((typ === T.TopAbs_WIRE || typ === T.TopAbs_EDGE) && oc.BRep_Tool.IsClosed(e.form.wrapped)) {
        const draht = typ === T.TopAbs_WIRE ? r(oc.TopoDS.Wire(e.form.wrapped)) : r(r(new oc.BRepBuilderAPI_MakeWire(r(oc.TopoDS.Edge(e.form.wrapped)))).Wire());
        const bau = r(new oc.BRepBuilderAPI_MakeFace(draht, true));
        if (!bau.IsDone()) throw fehler("ungueltige_eingabe", "Die Kurve liegt nicht in einer Ebene.");
        flaeche = r(bau.Face());
      } else throw fehler("ungueltige_eingabe", "Drehen braucht eine Fläche, Region oder geschlossene ebene Kurve.");

      const ad = r(new oc.BRepAdaptor_Surface(flaeche, true));
      if (ad.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) throw fehler("ungueltige_eingabe", "Das Profil muss eben sein.");
      const ebene = r(ad.Plane());
      const n = pnt(r(r(ebene.Axis()).Direction())), o = pnt(r(ebene.Location()));
      if (Math.abs(skalar(n, d)) > 1e-7 || Math.abs(skalar(n, [a[0] - o[0], a[1] - o[1], a[2] - o[2]])) > DREHEN_TOLERANZ)
        throw fehler("ungueltige_eingabe", "Die Drehachse muss in der Ebene des Profils liegen.");
      // s = Abstand von der Achse innerhalb der Ebene (mit Vorzeichen). Bis DREHEN_ACHSE gilt ein Punkt als auf der
      // Achse – ab da baut MakeRevol einen echten Abstand (Haarbohrung) bzw. einen sich selbst schneidenden Körper.
      const u = norm(kreuz(d, n));
      const bereiche = e.kante.unter.map((k) => this.achsAbstand(k, a, u, d));
      const smin = bereiche.reduce((m, b) => Math.min(m, b.min), Infinity), smax = bereiche.reduce((m, b) => Math.max(m, b.max), -Infinity);
      const achsSchnitt = () => fehler("ungueltige_eingabe", "Das Profil schneidet die Drehachse.", { min: smin, max: smax });
      if (smin < -DREHEN_ACHSE && smax > DREHEN_ACHSE) throw achsSchnitt();
      if (!this.profilGueltig(e, flaeche, bereiche)) throw fehler("ungueltige_eingabe", "Das Profil überschneidet sich selbst oder ist keine gültige Fläche.");
      const unsicher = bereiche.some((b) => b.unsicher);

      // Gedreht wird eine Kopie des Profils, schon in Startlage. MakeRevol hängt sonst an jede gemeinsame Profilkante
      // neue PCurves: das Profil – ein veröffentlichtes, also unveränderliches Shape – wüchse mit jedem Aufruf, und
      // Vorschauen würden immer langsamer (gemessen: 90°-Drehung 6 → 370 ms nach 150 Aufrufen). Die Historie läuft
      // über die Kopie zurück auf die Teilformen des Eintrags.
      const ax = r(new oc.gp_Ax1(r(new oc.gp_Pnt(...a)), r(new oc.gp_Dir(...d))));
      const lage = r(new oc.gp_Trsf());
      const rest = start % 360; // wie fmod in fwkern
      if (rest !== 0) lage.SetRotation(ax, (rest * Math.PI) / 180);
      const kopie = r(new oc.BRepBuilderAPI_Transform(flaeche, lage, true, false));
      // Unsichere Achsprüfung: ein Fehlschlag, eine OpenCascade-Ausnahme oder ein ungültiger Körper heißt dann, dass
      // das Profil die Achse doch schneidet (fwkern ebenso)
      let dreh: TopoShape, roh: TopoShape;
      try {
        dreh = r(new oc.BRepPrimAPI_MakeRevol(r(kopie.Shape()), ax, voll ? 2 * Math.PI : (winkel * Math.PI) / 180, false));
        if (!dreh.IsDone()) throw unsicher ? achsSchnitt() : fehler("geometrie_fehlgeschlagen", "Das Drehen ist fehlgeschlagen.");
        roh = r(dreh.Shape());
        if (unsicher) {
          const pruef = r(new oc.BRepCheck_Analyzer(roh, true)), ok = pruef.IsValid() as boolean;
          analyseLeeren(oc, pruef);
          if (!ok) throw achsSchnitt();
        }
      } catch (x) {
        if (unsicher && !(x instanceof KernFehler)) throw achsSchnitt();
        throw x;
      }
      const form = cast(roh);
      // Bild jeder Teilform des Eintrags in der Kopie (mitHistorie fragt mit genau diesen Objekten)
      const bilder = new Map<TopoShape, TopoShape>();
      for (const s of [...e.flaeche.unter, ...e.kante.unter]) {
        const [b, ...weitere] = listeZuArray(oc, kopie.Modified(s));
        for (const w of weitere) w.delete();
        if (b) bilder.set(s, b);
      }
      const nachtrag = new Map<TopoShape, TopoShape>();
      try {
        if (voll) this.drehNachtrag(dreh, form.wrapped, e, bilder, bereiche, a, d, nachtrag);
        const leer = () => new oc.NCollection_List_TopoDS_Shape();
        const historie: Historie = {
          // Unverändert übernommene Teilformen (Profilkanten an der Startfläche) meldet MakeRevol nicht: hier als
          // „geändert in ihr Bild“, damit der Tag mitkommt
          Modified: (s) => {
            const b = bilder.get(s);
            if (!b) return leer();
            const liste = dreh.Modified(b);
            if (liste.Size() > 0 || dreh.IsDeleted(b)) return liste;
            liste.delete();
            return arrayZuListe(oc, [b]);
          },
          Generated: (s) => {
            const b = bilder.get(s);
            if (!b) return leer();
            const liste = dreh.Generated(b);
            const extra = liste.Size() === 0 ? nachtrag.get(s) : undefined;
            if (!extra) return liste;
            liste.delete();
            return arrayZuListe(oc, [extra]);
          },
        };
        const erg = this.mitHistorie(form, historie, [e]);
        if (unsicher) this.eintrag(erg.handle).gueltig = true; // eben geprüft – info spart den zweiten Analyzer
        return { koerper: erg.handle, historie: erg.historie };
      } finally {
        for (const f of nachtrag.values()) f.delete();
        for (const b of bilder.values()) b.delete();
      }
    } finally {
      gc();
    }
  }

  // Selbstüberschneidung vor MakeRevol prüfen – sonst baut WASM aus einer Schleife einen ungültigen Körper, fwkern
  // meldet geometrie_fehlgeschlagen, und bei 360° entsteht in beiden ein „gültiger“ Körper mit Volumen 0.
  // Ein einzelner Draht nur aus Strecken wird direkt in der Ebene geprüft (ohne OCCT, kein Heap), eine einzelne
  // Kreis- oder Ellipsenkante kann sich nicht schneiden; alles andere prüft BRepCheck auf der einen Profilfläche
  // (~14 KB WASM-Heap je Aufruf), gemerkt am Eintrag – Profile sind unveränderlich. (wie fwkern)
  private profilGueltig(e: Eintrag, flaeche: TopoShape, bereiche: AchsBereich[]): boolean {
    const strecken = bereiche.map((b) => b.strecke);
    if (strecken.every((s) => s !== undefined) && drahtZahl(this.oc, flaeche) === 1) return !streckenUeberschneiden(strecken as Strecke[]);
    if (bereiche.length === 1 && bereiche[0].kegelschnitt) return true;
    if (e.form.wrapped.ShapeType() === this.oc.TopAbs_ShapeEnum.TopAbs_FACE) return this.gueltig(e);
    if (e.profilGueltig === undefined) {
      const pruef = new this.oc.BRepCheck_Analyzer(flaeche, true);
      e.profilGueltig = pruef.IsValid() as boolean;
      analyseLeeren(this.oc, pruef);
      pruef.delete();
    }
    return e.profilGueltig;
  }

  // s = (P − a)·u längs einer Kante (Abstand von der Achse in der Profilebene): kleinster und größter Wert.
  // Exakt: Strecken über ihre Enden, Kreise und Ellipsen zusätzlich über ihre Extremstellen. B-Spline und Bézier:
  // Stützstellen je Knotenintervall (2·Grad + 2, zusammen mindestens 64); reichen die Pole (die Kurve liegt in ihrer
  // konvexen Hülle) über die Achse, ohne dass eine Stützstelle es tut, werden die Extremstellen nachgeschärft – bleibt
  // die Kurve dann diesseits, ist die Kante „unsicher“. Andere Kurven: 64 Stützstellen, nachgeschärft und unsicher,
  // sobald sie der Achse näher als DREH_NAEHE kommen. Gleiche Stützstellen und Schritte wie fwkern.
  private achsAbstand(kante: TopoShape, a: Vec3, u: Vec3, d: Vec3): AchsBereich {
    const oc = this.oc;
    const C = oc.GeomAbs_CurveType;
    const [r, gc] = localGC();
    try {
      const c = r(new oc.BRepAdaptor_Curve(r(oc.TopoDS.Edge(kante))));
      const t0 = c.FirstParameter() as number, t1 = c.LastParameter() as number;
      const rel = (p: Vec3): Vec3 => [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
      const punkt = (t: number): Vec3 => {
        const q = c.Value(t);
        const p = pnt(q);
        q.delete(); // bis zu ~1700 Auswertungen je Kante: nicht erst am Ende freigeben
        return p;
      };
      const wert = (t: number) => skalar(rel(punkt(t)), u);
      const typ = c.GetType();
      if (typ === C.GeomAbs_Line) {
        const p0 = rel(punkt(t0)), p1 = rel(punkt(t1));
        const s0 = skalar(p0, u), s1 = skalar(p1, u);
        return { min: Math.min(s0, s1), max: Math.max(s0, s1), unsicher: false, strecke: [s0, skalar(p0, d), s1, skalar(p1, d)] };
      }
      if (typ === C.GeomAbs_Circle || typ === C.GeomAbs_Ellipse) {
        // P(t) = O + A·cos t·X + B·sin t·Y → Extremstellen von s bei atan2(B·(Y·u), A·(X·u)) und + π
        const kreis = typ === C.GeomAbs_Circle;
        const k = r(kreis ? c.Circle() : c.Ellipse());
        const [A, B] = kreis ? [1, 1] : [k.MajorRadius() as number, k.MinorRadius() as number];
        const x = pnt(r(r(k.XAxis()).Direction())), y = pnt(r(r(k.YAxis()).Direction()));
        const stern = Math.atan2(B * skalar(y, u), A * skalar(x, u));
        const ts = [t0, t1];
        for (const t of [stern, stern + Math.PI]) {
          const tn = t0 + ((((t - t0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
          if (tn <= t1) ts.push(tn);
        }
        const werte = ts.map(wert);
        return { min: Math.min(...werte), max: Math.max(...werte), unsicher: false, kegelschnitt: true };
      }
      // Pole begrenzen B-Spline und Bézier (konvexe Hülle; rational mit positiven Gewichten ebenso)
      let huelle: [number, number] | undefined;
      let grenzen = [t0, t1];
      let jeIntervall = 64;
      if (typ === C.GeomAbs_BSplineCurve || typ === C.GeomAbs_BezierCurve) {
        const kurve = r(typ === C.GeomAbs_BSplineCurve ? c.BSpline() : c.Bezier()); // mit der Lage der Kante
        let lo = Infinity, hi = -Infinity;
        for (let i = 1; i <= kurve.NbPoles(); i++) {
          const q = kurve.Pole(i);
          const s = skalar(rel(pnt(q)), u);
          q.delete();
          lo = Math.min(lo, s);
          hi = Math.max(hi, s);
        }
        huelle = [lo, hi];
        if (typ === C.GeomAbs_BSplineCurve) {
          const innen: number[] = [];
          for (let i = 1; i <= kurve.NbKnots(); i++) {
            const k = kurve.Knot(i) as number;
            if (k > t0 && k < t1) innen.push(k);
          }
          grenzen = [t0, ...innen, t1];
        }
        jeIntervall = Math.max(2 * kurve.Degree() + 2, Math.ceil(64 / (grenzen.length - 1)));
      }
      const ts: number[] = [];
      for (let i = 0; i + 1 < grenzen.length; i++) {
        const lo = grenzen[i], hi = grenzen[i + 1];
        ts.push(lo);
        for (let k = 1; k <= jeIntervall; k++) ts.push(lo + ((hi - lo) * k) / (jeIntervall + 1));
      }
      ts.push(t1);
      const ss = ts.map(wert);
      let min = Infinity, max = -Infinity;
      for (const s of ss) {
        min = Math.min(min, s); // nicht Math.min(...ss): bei ~10⁵ Stützstellen (große Splines) läuft der Stapel über
        max = Math.max(max, s);
      }
      // Nachschärfen: Goldener Schnitt (feste 48 Schritte) zwischen den Nachbarn der 16 kleinsten lokalen Extremstellen
      // von vz·s. Lokal heißt: kein Nachbar ist kleiner (Plateaus zählen mit).
      const schaerfen = (vz: number): number => {
        const kandidaten: number[] = [];
        for (let i = 0; i < ts.length; i++)
          if (!(i > 0 && vz * ss[i - 1] < vz * ss[i]) && !(i + 1 < ts.length && vz * ss[i + 1] < vz * ss[i])) kandidaten.push(i);
        kandidaten.sort((x, y) => vz * ss[x] - vz * ss[y] || x - y);
        const g = (Math.sqrt(5) - 1) / 2;
        let beste = Infinity;
        for (const i of kandidaten.slice(0, 16)) {
          let lo = ts[Math.max(0, i - 1)], hi = ts[Math.min(ts.length - 1, i + 1)];
          let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo);
          let f1 = vz * wert(x1), f2 = vz * wert(x2);
          for (let schritt = 0; schritt < 48; schritt++) {
            if (f1 <= f2) {
              hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = vz * wert(x1);
            } else {
              lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = vz * wert(x2);
            }
          }
          beste = Math.min(beste, f1, f2);
        }
        return vz * beste;
      };
      const offenUnten = () => (huelle ? huelle[0] < -DREHEN_ACHSE : min < DREH_NAEHE) && min >= -DREHEN_ACHSE;
      const offenOben = () => (huelle ? huelle[1] > DREHEN_ACHSE : max > -DREH_NAEHE) && max <= DREHEN_ACHSE;
      if (offenUnten()) min = Math.min(min, schaerfen(1));
      if (offenOben()) max = Math.max(max, schaerfen(-1));
      return { min, max, unsicher: offenUnten() || offenOben() };
    } finally {
      gc();
    }
  }

  // Voller Umlauf: OpenCascade entfernt die Naht aus ebenen Ringflächen und meldet für deren Profilkante weder
  // Generated noch Modified (IsDeleted = true; so auch fwkern/OCCT 7.9.3). Zugeordnet wird geometrisch ohne
  // Abstandsrechnung (BRepExtrema kostete ~15 KB WASM-Heap je Umlauf): gesucht ist die freie ebene Fläche senkrecht
  // zur Achse, in der der Kantenmittelpunkt M liegt und deren Ecken M radial einschließen (kleinster bis größter
  // Achsabstand; nur ein Achsabstand = Scheibe ab 0). Füllt `aus` mit Original-Kante → Fläche (eigene Hüllen, der
  // Aufrufer gibt sie frei); Kanten auf der Achse überstreichen nichts. (wie fwkern)
  private drehNachtrag(dreh: TopoShape, form: TopoShape, e: Eintrag, bilder: Map<TopoShape, TopoShape>, bereiche: AchsBereich[], a: Vec3, d: Vec3, aus: Map<TopoShape, TopoShape>) {
    const oc = this.oc;
    const { karte, unter } = karteBauen(oc, form, "flaeche");
    const [r, gc] = localGC();
    // Höhe längs der Achse und Achsabstand eines Punkts
    const lage = (p: Vec3): [number, number] => {
      const v: Vec3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
      const h = skalar(v, d);
      return [h, Math.hypot(v[0] - h * d[0], v[1] - h * d[1], v[2] - h * d[2])];
    };
    try {
      const belegt = new Set<number>();
      const offen: number[] = [];
      e.kante.unter.forEach((k, j) => {
        const b = bilder.get(k);
        const erzeugt = b ? listeZuArray(oc, dreh.Generated(b)) : [];
        for (const g of erzeugt) belegt.add(karte.FindIndex(g));
        for (const g of erzeugt) g.delete();
        if (b && erzeugt.length === 0 && Math.max(Math.abs(bereiche[j].min), Math.abs(bereiche[j].max)) > DREHEN_ACHSE) offen.push(j);
      });
      if (offen.length === 0) return;
      // Kandidaten einmal vermessen: freie ebene Flächen senkrecht zur Achse → Höhe und radialer Bereich
      const ringe: { i: number; m: Vec3; n: Vec3; rmin: number; rmax: number }[] = [];
      unter.forEach((f, i) => {
        if (belegt.has(i + 1)) return;
        const ad = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(f)), true));
        if (ad.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) return;
        const ebene = r(ad.Plane());
        const n = pnt(r(r(ebene.Axis()).Direction()));
        if (Math.abs(Math.abs(skalar(n, d)) - 1) > 1e-9) return;
        let rmin = Infinity, rmax = -Infinity;
        const ex = r(new oc.TopExp_Explorer(f, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
        for (; ex.More(); ex.Next()) {
          const radius = lage(pnt(r(oc.BRep_Tool.Pnt(r(oc.TopoDS.Vertex(r(ex.Value())))))))[1];
          rmin = Math.min(rmin, radius);
          rmax = Math.max(rmax, radius);
        }
        if (!(rmax >= rmin)) return;
        if (rmax - rmin <= DREHEN_TOLERANZ) rmin = 0;
        ringe.push({ i, m: pnt(r(ebene.Location())), n, rmin, rmax });
      });
      for (const j of offen) {
        const c = r(new oc.BRepAdaptor_Curve(r(oc.TopoDS.Edge(bilder.get(e.kante.unter[j])))));
        const m = pnt(r(c.Value((c.FirstParameter() + c.LastParameter()) / 2)));
        const radius = lage(m)[1];
        const ring = ringe.find((g) =>
          !belegt.has(g.i + 1) &&
          Math.abs(skalar(g.n, [m[0] - g.m[0], m[1] - g.m[1], m[2] - g.m[2]])) <= DREHEN_TOLERANZ &&
          radius >= g.rmin - DREHEN_TOLERANZ && radius <= g.rmax + DREHEN_TOLERANZ);
        if (!ring) continue;
        belegt.add(ring.i + 1);
        aus.set(e.kante.unter[j], unter[ring.i]);
      }
    } finally {
      gc();
      const behalten = new Set(aus.values());
      for (const f of unter) if (!behalten.has(f)) f.delete();
      karte.delete();
    }
  }

  private kantenOperation(art: "rundung" | "fase", koerper: Handle, kanten: Tag[], mass: number) {
    const oc = this.oc;
    if (!(mass > 0)) throw fehler("ungueltige_eingabe", art === "rundung" ? "Der Radius muss größer als 0 sein" : "Die Breite muss größer als 0 sein");
    if (kanten.length === 0) throw fehler("ungueltige_eingabe", "Es ist keine Kante gewählt");
    const e = this.eintrag(koerper);
    const [r, gc] = localGC();
    try {
      const op = r(art === "rundung" ? new oc.BRepFilletAPI_MakeFillet(e.form.wrapped) : new oc.BRepFilletAPI_MakeChamfer(e.form.wrapped));
      for (const t of kanten) {
        const { art: a, s } = this.teilform(e, t);
        if (a !== "kante") throw fehler("ungueltige_eingabe", `Tag ${t} ist keine Kante`, { tag: t });
        op.Add(mass, r(oc.TopoDS.Edge(s)));
      }
      op.Build(r(new oc.Message_ProgressRange()));
      if (!op.IsDone()) throw fehler("geometrie_fehlgeschlagen", art === "rundung" ? "Die Rundung passt nicht – Radius kleiner wählen" : "Die Fase passt nicht – Breite kleiner wählen", { mass });
      const erg = this.mitHistorie(cast(op.Shape()), op, [e]);
      this.pruefen(erg.handle);
      return { koerper: erg.handle, historie: erg.historie };
    } finally {
      gc();
    }
  }

  op_rundung({ koerper, kanten, radius }: Anfragen["rundung"]): Ergebnisse["rundung"] {
    return this.kantenOperation("rundung", koerper, kanten, radius);
  }

  op_fase({ koerper, kanten, breite }: Anfragen["fase"]): Ergebnisse["fase"] {
    return this.kantenOperation("fase", koerper, kanten, breite);
  }

  // ── Flächen versetzen (F13 A4, eben) ──────────────────────────────────────────────────────────────────────────
  // Prüfreihenfolge, Grenzen und Meldungen wie fwkern (native/src/fwkern/geometry.cpp). Je Fläche ein Schritt: Prisma
  // der Fläche entlang ±n, vereinen bzw. abziehen (SimplifyResult vereint die koplanaren Stücke der Nachbarn). Die
  // Deckfläche des Prismas trägt den Tag der Fläche, ihre Kanten die Tags der Flächenkanten – so behalten Fläche und
  // Kanten ihre Tags; die übrigen Prisma-Tags sind Zwischenstand und fallen aus der Historie.
  op_flaechenVersetzen({ koerper, flaechen, abstand }: Anfragen["flaechenVersetzen"]): Ergebnisse["flaechenVersetzen"] {
    if (typeof abstand !== "number" || !Number.isFinite(abstand)) throw fehler("ungueltige_eingabe", "Der Abstand muss eine endliche Zahl sein");
    if (Math.abs(abstand) < 1e-9) throw fehler("ungueltige_eingabe", "Der Abstand darf nicht 0 sein");
    if (!Array.isArray(flaechen) || flaechen.length === 0) throw fehler("ungueltige_eingabe", "Es ist keine Fläche gewählt");
    let aktuell = koerper;
    let historie: TagHistorie | null = null;
    const zwischen: Handle[] = [];
    try {
      for (const tag of [...new Set(flaechen)]) {
        const schritt = this.flaecheVersetzen(this.eintrag(aktuell), tag, abstand);
        if (aktuell !== koerper) zwischen.push(aktuell);
        aktuell = schritt.handle;
        historie = historie ? verketten(historie, schritt.historie) : schritt.historie;
      }
    } catch (e) {
      if (aktuell !== koerper) zwischen.push(aktuell);
      throw e;
    } finally {
      for (const h of zwischen) this.freigeben(h);
    }
    return { koerper: aktuell, historie: historie! };
  }

  private flaecheVersetzen(e: Eintrag, tag: Tag, abstand: number): { handle: Handle; historie: TagHistorie } {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    const { art, s } = this.teilform(e, tag);
    if (art !== "flaeche") throw fehler("ungueltige_eingabe", `Tag ${tag} ist keine Fläche`, { tag });
    const f = cast(oc.TopoDS.Face(s)) as Face;
    const typ = f.geomType;
    if (typ === "CYLINDRE") return this.zylinderVersetzen(e, s, f, tag, abstand);
    if (typ !== "PLANE") throw fehler("nicht_unterstuetzt", "Kegel, Kugel und Freiformflächen versetzen geht nur im Desktop-Kern", { tag });
    const n = norm(tupel(f.normalAt()));
    const o = tupel(f.center);
    const [r, gc] = localGC();
    const zwischen: Handle[] = [];
    try {
      // Nachbarn: Flächen mit einer gemeinsamen Kante. Senkrecht = eben mit |n·n'| ≤ VERSATZ_SENKRECHT oder Zylinder
      // mit Achse ∥ n. Ihre Ausdehnung längs n (Ecken) begrenzt den Versatz: liegt ein Nachbar hinter der Fläche
      // (Wand eines Quaders), darf sie höchstens bis zu seinem Ende nach innen; liegt er davor (Wand einer Tasche über
      // ihrem Boden), höchstens bis zu seinem Ende nach außen.
      const eigeneKanten = new Set<number>();
      const kx = r(new oc.TopExp_Explorer(s, T.TopAbs_EDGE, T.TopAbs_SHAPE));
      for (; kx.More(); kx.Next()) eigeneKanten.add(e.kante.karte.FindIndex(kx.Current()));
      let grenzeInnen = Infinity, grenzeAussen = Infinity;
      for (let i = 0; i < e.flaeche.unter.length; i++) {
        const g = e.flaeche.unter[i];
        if (e.flaeche.tags[i] === tag) continue;
        let nachbar = false;
        const gx = r(new oc.TopExp_Explorer(g, T.TopAbs_EDGE, T.TopAbs_SHAPE));
        for (; gx.More() && !nachbar; gx.Next()) nachbar = eigeneKanten.has(e.kante.karte.FindIndex(gx.Current()));
        if (!nachbar) continue;
        const gf = cast(oc.TopoDS.Face(g)) as Face;
        let senkrecht = false;
        if (gf.geomType === "PLANE") senkrecht = Math.abs(skalar(norm(tupel(gf.normalAt())), n)) <= VERSATZ_SENKRECHT;
        else if (gf.geomType === "CYLINDRE") {
          const a = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(g)), true));
          const achse = pnt(r(r(r(a.Cylinder()).Axis()).Direction()));
          senkrecht = Math.hypot(...kreuz(norm(achse), n)) <= VERSATZ_SENKRECHT;
        }
        if (!senkrecht) throw fehler("nicht_unterstuetzt", "Schräge oder runde Nachbarflächen gehen nur im Desktop-Kern", { tag });
        let lo = Infinity, hi = -Infinity;
        const vx = r(new oc.TopExp_Explorer(g, T.TopAbs_VERTEX, T.TopAbs_SHAPE));
        for (; vx.More(); vx.Next()) {
          const d = skalar(pnt(r(oc.BRep_Tool.Pnt(r(oc.TopoDS.Vertex(vx.Current()))))), n) - skalar(o, n);
          lo = Math.min(lo, d);
          hi = Math.max(hi, d);
        }
        if (hi <= VERSATZ_LAGE) grenzeInnen = Math.min(grenzeInnen, -lo);
        else if (lo >= -VERSATZ_LAGE) grenzeAussen = Math.min(grenzeAussen, hi);
      }
      const grenze = abstand < 0 ? grenzeInnen : grenzeAussen;
      if (Math.abs(abstand) >= grenze - VERSATZ_LAGE) throw versatzGrenze(abstand, grenze, tag);
      // Prisma zwischen Fläche und verschobener Fläche (Deckfläche). Gebaut von der Deckfläche zurück: so zeigen die
      // Mantelflächen wie die Nachbarn (eine Bohrung bleibt nach dem Vereinen ein Zylinder – vorwärts gebaut läge die
      // Achse umgekehrt, und SimplifyResult vereinte die beiden Stücke nicht)
      const verschiebung = r(new oc.gp_Trsf());
      verschiebung.SetTranslation(r(new oc.gp_Vec(n[0] * abstand, n[1] * abstand, n[2] * abstand)));
      const deckflaeche = r(new oc.BRepBuilderAPI_Transform(s, verschiebung, true, false)).Shape();
      const prisma = r(new oc.BRepPrimAPI_MakePrism(deckflaeche, r(new oc.gp_Vec(-n[0] * abstand, -n[1] * abstand, -n[2] * abstand)), false, true));
      if (!prisma.IsDone()) throw fehler("geometrie_fehlgeschlagen", "Das Versatz-Prisma ist fehlgeschlagen", { tag });
      const werkzeug = this.neu(cast(prisma.Shape()));
      zwischen.push(werkzeug);
      const w = this.eintrag(werkzeug);
      const zwischenTags = new Set<Tag>([...w.flaeche.tags, ...w.kante.tags]);
      const deck = w.flaeche.unter.findIndex((x) => {
        const xf = cast(oc.TopoDS.Face(x)) as Face;
        return xf.geomType === "PLANE" && Math.abs(Math.abs(skalar(norm(tupel(xf.normalAt())), n)) - 1) <= 1e-9 && Math.abs(skalar(tupel(xf.center), n) - skalar(o, n) - abstand) <= 1e-6;
      });
      if (deck < 0) throw fehler("geometrie_fehlgeschlagen", "Das Versatz-Prisma hat keine Deckfläche", { tag });
      w.flaeche.tags[deck] = tag;
      // Kanten der Deckfläche ↔ Kanten der Fläche über die Mitte (um n·abstand verschoben)
      const kantenMitte = (k: TopoShape): Vec3 => tupel((cast(oc.TopoDS.Edge(k)) as Edge).pointAt(0.5));
      const dx = r(new oc.TopExp_Explorer(w.flaeche.unter[deck], T.TopAbs_EDGE, T.TopAbs_SHAPE));
      const original = [...eigeneKanten].filter((i) => i > 0).map((i) => ({ tag: e.kante.tags[i - 1], m: kantenMitte(e.kante.unter[i - 1]) }));
      for (; dx.More(); dx.Next()) {
        const j = w.kante.karte.FindIndex(dx.Current());
        if (j <= 0) continue;
        const m = kantenMitte(dx.Current());
        const treffer = original.find((x) => Math.hypot(x.m[0] + n[0] * abstand - m[0], x.m[1] + n[1] * abstand - m[1], x.m[2] + n[2] * abstand - m[2]) <= 1e-6);
        if (treffer) w.kante.tags[j - 1] = treffer.tag;
      }
      for (const t of [tag, ...original.map((x) => x.tag)]) zwischenTags.delete(t);
      const erg = this.boolesch(abstand > 0 ? "vereinen" : "abziehen", e, [w]);
      // Die Fläche muss danach noch da sein (sonst wäre sie verschwunden, z. B. ein Taschenboden durch die Platte)
      if (!this.eintrag(erg.handle).flaeche.tags.includes(tag)) {
        this.freigeben(erg.handle);
        throw versatzGrenze(abstand, NaN, tag);
      }
      return { handle: erg.handle, historie: ohneZwischenTags(erg.historie, zwischenTags) };
    } finally {
      for (const h of zwischen) this.freigeben(h);
      gc();
    }
  }

  // F11 B6, runde Flächen: voller Zylinder (Bohrung, Bolzen), dessen Nachbarn lauter Planflächen ⟂ Achse an seinen
  // beiden Enden sind – Rohr zwischen altem und neuem Radius über [t_min, t_max], vereinen (+) bzw. abziehen (−). Die
  // Rohrwand auf dem neuen Radius trägt den Tag der Fläche, ihre Kreiskanten die Tags der alten Kreiskanten (wie
  // fwkern; dort gehen andere runde Flächen über BRepOffset_MakeOffset).
  private zylinderVersetzen(e: Eintrag, s: TopoShape, f: Face, tag: Tag, abstand: number): { handle: Handle; historie: TagHistorie } {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    const [r, gc] = localGC();
    const zwischen: Handle[] = [];
    try {
      const ad = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(s)), true));
      const zyl = r(ad.Cylinder());
      const ax = r(zyl.Axis());
      const a = norm(pnt(r(ax.Direction())));
      const c0 = pnt(r(ax.Location()));
      const R = zyl.Radius();
      const { uMin, uMax } = f.UVBounds;
      if (uMax - uMin < 2 * Math.PI - 1e-9) throw fehler("nicht_unterstuetzt", "Teilzylinder versetzen geht nur im Desktop-Kern", { tag });
      const lageT = (p: Vec3) => skalar([p[0] - c0[0], p[1] - c0[1], p[2] - c0[2]], a);
      const bohrung = zylinderBohrung(f, c0, a);
      const rNeu = bohrung ? R - abstand : R + abstand;
      let tMin = Infinity, tMax = -Infinity;
      const vx = r(new oc.TopExp_Explorer(s, T.TopAbs_VERTEX, T.TopAbs_SHAPE));
      for (; vx.More(); vx.Next()) {
        const t = lageT(pnt(r(oc.BRep_Tool.Pnt(r(oc.TopoDS.Vertex(vx.Current()))))));
        tMin = Math.min(tMin, t);
        tMax = Math.max(tMax, t);
      }
      // Nachbarn: lauter Planflächen ⟂ Achse an einem der beiden Enden
      const eigeneKanten = new Set<number>();
      const kx = r(new oc.TopExp_Explorer(s, T.TopAbs_EDGE, T.TopAbs_SHAPE));
      for (; kx.More(); kx.Next()) eigeneKanten.add(e.kante.karte.FindIndex(kx.Current()));
      for (let i = 0; i < e.flaeche.unter.length; i++) {
        const g = e.flaeche.unter[i];
        if (e.flaeche.tags[i] === tag) continue;
        let nachbar = false;
        const gx = r(new oc.TopExp_Explorer(g, T.TopAbs_EDGE, T.TopAbs_SHAPE));
        for (; gx.More() && !nachbar; gx.Next()) nachbar = eigeneKanten.has(e.kante.karte.FindIndex(gx.Current()));
        if (!nachbar) continue;
        const gf = cast(oc.TopoDS.Face(g)) as Face;
        const t = gf.geomType === "PLANE" ? lageT(tupel(gf.center)) : NaN;
        const ok = gf.geomType === "PLANE" && Math.hypot(...kreuz(norm(tupel(gf.normalAt())), a)) <= VERSATZ_SENKRECHT && (Math.abs(t - tMin) <= VERSATZ_LAGE || Math.abs(t - tMax) <= VERSATZ_LAGE);
        if (!ok) throw fehler("nicht_unterstuetzt", "Schräge oder runde Nachbarflächen gehen nur im Desktop-Kern", { tag });
      }
      if (!(rNeu > VERSATZ_LAGE)) throw versatzGrenze(abstand, R, tag);
      // Rohr zwischen den Radien
      const basis: Vec3 = [c0[0] + a[0] * tMin, c0[1] + a[1] * tMin, c0[2] + a[2] * tMin];
      const ax2 = r(new oc.gp_Ax2(r(new oc.gp_Pnt(...basis)), r(new oc.gp_Dir(...a))));
      const aussen = this.neu(cast(r(new oc.BRepPrimAPI_MakeCylinder(ax2, Math.max(R, rNeu), tMax - tMin)).Solid()));
      zwischen.push(aussen);
      const innen = this.neu(cast(r(new oc.BRepPrimAPI_MakeCylinder(ax2, Math.min(R, rNeu), tMax - tMin)).Solid()));
      zwischen.push(innen);
      const rohr = this.boolesch("abziehen", this.eintrag(aussen), [this.eintrag(innen)]).handle;
      zwischen.push(rohr);
      const w = this.eintrag(rohr);
      const zwischenTags = new Set<Tag>([...w.flaeche.tags, ...w.kante.tags]);
      const wand = w.flaeche.unter.findIndex((x) => {
        const xf = cast(oc.TopoDS.Face(x)) as Face;
        if (xf.geomType !== "CYLINDRE") return false;
        const xa = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(x)), true));
        return Math.abs(r(xa.Cylinder()).Radius() - rNeu) <= 1e-7;
      });
      if (wand < 0) throw fehler("geometrie_fehlgeschlagen", "Das Versatz-Rohr hat keine Wand", { tag });
      w.flaeche.tags[wand] = tag;
      zwischenTags.delete(tag);
      // Kanten der neuen Wand ↔ Kanten der alten: je Ende (t_min, t_max, sonst Naht) eins zu eins, sonst über die
      // radial auf den neuen Radius geschobene Mitte
      const kantenMitte = (k: TopoShape): Vec3 => tupel((cast(oc.TopoDS.Edge(k)) as Edge).pointAt(0.5));
      const stufe = (m: Vec3) => {
        const t = lageT(m);
        return Math.abs(t - tMin) <= 1e-6 ? "u" : Math.abs(t - tMax) <= 1e-6 ? "o" : "n";
      };
      const alt = [...eigeneKanten].filter((i) => i > 0).map((i) => {
        const m = kantenMitte(e.kante.unter[i - 1]);
        const t = lageT(m);
        const q: Vec3 = [c0[0] + a[0] * t, c0[1] + a[1] * t, c0[2] + a[2] * t];
        return { tag: e.kante.tags[i - 1], stufe: stufe(m), m: [q[0] + (m[0] - q[0]) * (rNeu / R), q[1] + (m[1] - q[1]) * (rNeu / R), q[2] + (m[2] - q[2]) * (rNeu / R)] as Vec3 };
      });
      const neuK: { j: number; stufe: string; m: Vec3 }[] = [];
      const dx = r(new oc.TopExp_Explorer(w.flaeche.unter[wand], T.TopAbs_EDGE, T.TopAbs_SHAPE));
      for (; dx.More(); dx.Next()) {
        const j = w.kante.karte.FindIndex(dx.Current());
        if (j > 0 && !neuK.some((x) => x.j === j)) neuK.push({ j, stufe: stufe(kantenMitte(dx.Current())), m: kantenMitte(dx.Current()) });
      }
      for (const k of neuK) {
        const gleich = alt.filter((x) => x.stufe === k.stufe);
        const treffer = gleich.length === 1 && neuK.filter((x) => x.stufe === k.stufe).length === 1 ? gleich[0] : gleich.find((x) => Math.hypot(x.m[0] - k.m[0], x.m[1] - k.m[1], x.m[2] - k.m[2]) <= 1e-6);
        if (!treffer) continue;
        w.kante.tags[k.j - 1] = treffer.tag;
        zwischenTags.delete(treffer.tag);
      }
      const erg = this.boolesch(abstand > 0 ? "vereinen" : "abziehen", e, [w]);
      if (!this.eintrag(erg.handle).flaeche.tags.includes(tag)) {
        this.freigeben(erg.handle);
        throw versatzGrenze(abstand, NaN, tag);
      }
      return { handle: erg.handle, historie: ohneZwischenTags(erg.historie, zwischenTags) };
    } finally {
      for (const h of zwischen) this.freigeben(h);
      gc();
    }
  }

  // ── Schale (F13 A7) ───────────────────────────────────────────────────────────────────────────────────────────
  op_schale({ koerper, offen, dicke, richtung }: Anfragen["schale"]): Ergebnisse["schale"] {
    const oc = this.oc;
    if (typeof dicke !== "number" || !Number.isFinite(dicke) || !(dicke > 0)) throw fehler("ungueltige_eingabe", "Die Wandstärke muss größer als 0 sein");
    if (richtung !== "innen" && richtung !== "aussen") throw fehler("ungueltige_eingabe", "Richtung „innen“ oder „aussen“");
    if (!Array.isArray(offen) || offen.length === 0) throw fehler("ungueltige_eingabe", "Für eine Schale mindestens eine Fläche öffnen");
    const e = this.eintrag(koerper);
    if (richtung === "innen") {
      const box = e.form.boundingBox;
      const [min, max] = box.bounds as [Vec3, Vec3];
      box.delete();
      schaleGrenze(min, max, dicke);
    }
    const [r, gc] = localGC();
    try {
      const weg: TopoShape[] = [];
      for (const t of offen) {
        const { art, s } = this.teilform(e, t);
        if (art !== "flaeche") throw fehler("ungueltige_eingabe", `Tag ${t} ist keine Fläche`, { tag: t });
        weg.push(s);
      }
      const op = r(new oc.BRepOffsetAPI_MakeThickSolid());
      op.MakeThickSolidByJoin(
        e.form.wrapped,
        r(arrayZuListe(oc, weg)),
        richtung === "innen" ? -dicke : dicke,
        1e-6,
        oc.BRepOffset_Mode.BRepOffset_Skin,
        false,
        false,
        oc.GeomAbs_JoinType.GeomAbs_Intersection,
        false,
      );
      if (!op.IsDone()) throw fehler("geometrie_fehlgeschlagen", "Die Schale ist fehlgeschlagen – Wand dünner wählen oder Rundungen größer als die Wand", { dicke });
      const erg = this.mitHistorie(cast(op.Shape()), op, [e]);
      const v = measureVolume(this.eintrag(erg.handle).form as never);
      if (!this.gueltig(this.eintrag(erg.handle)) || !(v > 1e-9)) {
        this.freigeben(erg.handle);
        throw fehler("ungueltige_eingabe", "Wand zu dick – das Ergebnis ist kein gültiger Körper", { dicke });
      }
      return { koerper: erg.handle, historie: erg.historie };
    } finally {
      gc();
    }
  }

  // Nur starr, gespiegelt oder gleichmäßig skaliert (Vertrag, Matrix4) – gp_Trsf würde anderes still verfälschen
  private trsf(m: Matrix4): TopoShape {
    const oc = this.oc;
    if (!Array.isArray(m) || m.length !== 16 || m.some((v) => !Number.isFinite(v))) throw fehler("ungueltige_eingabe", "Die Matrix braucht 16 endliche Zahlen");
    if (Math.abs(m[3]) > 1e-12 || Math.abs(m[7]) > 1e-12 || Math.abs(m[11]) > 1e-12 || Math.abs(m[15] - 1) > 1e-12) throw fehler("ungueltige_eingabe", "Die Matrix muss affin sein (letzte Zeile 0 0 0 1)");
    const a: Vec3 = [m[0], m[1], m[2]], b: Vec3 = [m[4], m[5], m[6]], c: Vec3 = [m[8], m[9], m[10]];
    const q = skalar(a, a), eps = 1e-9 * Math.max(1, q);
    if (q < 1e-24 || Math.abs(skalar(b, b) - q) > eps || Math.abs(skalar(c, c) - q) > eps || Math.abs(skalar(a, b)) > eps || Math.abs(skalar(a, c)) > eps || Math.abs(skalar(b, c)) > eps)
      throw fehler("ungueltige_eingabe", "Die Matrix muss starr oder gleichmäßig skaliert sein");
    const t = new oc.gp_Trsf();
    t.SetValues(m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]);
    return t;
  }

  // Neue Abstammungslinien: frische Tags, Abbildung alt → neu in der Historie (Vertrag, Tags)
  op_einbacken({ handle, matrix }: Anfragen["einbacken"]): Ergebnisse["einbacken"] {
    const oc = this.oc;
    const e = this.eintrag(handle);
    const [r, gc] = localGC();
    try {
      const op = r(new oc.BRepBuilderAPI_Transform(e.form.wrapped, r(this.trsf(matrix)), true, false));
      const erg = this.mitHistorie(cast(op.Shape()), op, [e], true);
      return { handle: erg.handle, historie: erg.historie };
    } finally {
      gc();
    }
  }

  op_tessellieren({ handle, qualitaet }: Anfragen["tessellieren"]): Ergebnisse["tessellieren"] {
    const e = this.eintrag(handle);
    const opt = toleranz(e.form, qualitaet);
    const tagVonHash = (art: UnterArt) => {
      const m = new Map<number, Tag>();
      e[art].unter.forEach((s, i) => m.set(this.oc.ReplicadShapeHasher.HashCode(s, HASH_MAX), e[art].tags[i]));
      return m;
    };
    const fTag = tagVonHash("flaeche"), kTag = tagVonHash("kante");
    const form = e.form as AnyShape & { mesh?: Function; meshEdges?: Function };
    const hatFlaechen = e.flaeche.unter.length > 0;
    const m = hatFlaechen ? (form as never as { mesh(o: object): { vertices: number[]; normals: number[]; triangles: number[]; faceGroups: { start: number; count: number; faceId: number }[] } }).mesh(opt) : { vertices: [], normals: [], triangles: [], faceGroups: [] };
    const k = (form as never as { meshEdges(o: object): { lines: number[]; edgeGroups: { start: number; count: number; edgeId: number }[] } }).meshEdges(opt);
    const kanten = k.edgeGroups.map((g) => {
      // Segmentpaare → Polylinie (doppelte Zwischenpunkte entfernen)
      const p: number[] = [];
      for (let i = g.start; i < g.start + g.count; i++) {
        const x = k.lines[i * 3], y = k.lines[i * 3 + 1], z = k.lines[i * 3 + 2];
        const n = p.length;
        if (n >= 3 && p[n - 3] === x && p[n - 2] === y && p[n - 1] === z) continue;
        p.push(x, y, z);
      }
      return { tag: kTag.get(g.edgeId) ?? 0, punkte: new Float32Array(p) };
    });
    return {
      positionen: new Float32Array(m.vertices),
      normalen: new Float32Array(m.normals),
      indizes: new Uint32Array(m.triangles),
      flaechen: m.faceGroups.map((g) => ({ tag: fTag.get(g.faceId) ?? 0, start: g.start, anzahl: g.count })),
      kanten,
      fangpunkte: this.fangpunkte(e),
      toleranz: opt.tolerance,
    };
  }

  private fangpunkte(e: Eintrag): Netz["fangpunkte"] {
    const aus: Netz["fangpunkte"] = [];
    const gesehen = new Set<string>();
    // Math.round statt toFixed: −0,0000000001 und 0 sind derselbe Punkt (Kegelspitze auf der Achse)
    const schluessel = (p: Vec3) => p.map((v) => Math.round(v * 1e6)).join(",");
    e.kante.unter.forEach((s, i) => {
      const k = cast(this.oc.TopoDS.Edge(s)) as Edge;
      const tag = e.kante.tags[i];
      for (const p of [tupel(k.startPoint), tupel(k.endPoint)]) {
        if (gesehen.has(schluessel(p))) continue;
        gesehen.add(schluessel(p));
        aus.push({ art: "ecke", p, tag });
      }
      // Entartete Kante (Kegelspitze, Kugelpol): nur ihre Ecke zählt – wie in fwkern
      if (!k.isClosed && !this.oc.BRep_Tool.Degenerated(k.wrapped)) aus.push({ art: "kantenmitte", p: tupel(k.pointAt(0.5)), tag });
      const kreis = this.kreisVon(s);
      if (kreis) aus.push({ art: "zentrum", p: kreis.mitte, tag });
    });
    return aus;
  }

  private kreisVon(kante: TopoShape): KantenInfo["kreis"] | undefined {
    const oc = this.oc;
    const [r, gc] = localGC();
    try {
      const k = r(oc.TopoDS.Edge(kante));
      // Entartete Kanten (Kegelspitze, Kugelpol) sind keine Kreise – wie in fwkern kein Zentrum, kein Kreis
      if (oc.BRep_Tool.Degenerated(k)) return undefined;
      const a = r(new oc.BRepAdaptor_Curve(k));
      if (a.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Circle) return undefined;
      const c = r(a.Circle()), ax = r(c.Axis());
      return { mitte: pnt(r(c.Location())), normale: pnt(r(ax.Direction())), radius: c.Radius() };
    } finally {
      gc();
    }
  }

  op_info({ handle }: Anfragen["info"]): Ergebnisse["info"] {
    const oc = this.oc;
    const e = this.eintrag(handle);
    const typ = e.form.wrapped.ShapeType();
    const T = oc.TopAbs_ShapeEnum;
    const art: Info["art"] = typ === T.TopAbs_SOLID || typ === T.TopAbs_COMPSOLID || typ === T.TopAbs_COMPOUND ? "koerper" : typ === T.TopAbs_FACE || typ === T.TopAbs_SHELL ? "flaeche" : typ === T.TopAbs_EDGE || typ === T.TopAbs_WIRE ? "kurve" : "sonstige";
    let koerper = 0;
    const ex = new oc.TopExp_Explorer(e.form.wrapped, T.TopAbs_SOLID, T.TopAbs_SHAPE);
    for (; ex.More(); ex.Next()) koerper++;
    ex.delete();
    // Leere Ergebnisse (z. B. „schneiden“ ohne Überlappung) haben keinen Hüllquader – OCCT wirft dann
    const leer = e.flaeche.unter.length === 0 && e.kante.unter.length === 0;
    let min: Vec3 = [0, 0, 0], max: Vec3 = [0, 0, 0];
    if (!leer) {
      const box = e.form.boundingBox;
      [min, max] = box.bounds as [Vec3, Vec3];
      box.delete();
    }
    const gueltig = leer || this.gueltig(e);
    const flaechen: FlaechenInfo[] = e.flaeche.unter.map((s, i) => {
      const f = cast(oc.TopoDS.Face(s)) as Face;
      const t = flaechenTyp(f.geomType);
      // Fläche und Schwerpunkt aus einem Integral wie fwkern (replicads `center` integriert ein zweites Mal, adaptiv
      // auf 1e-7 – bei 50 000 Flächen der größte Teil von `info`)
      const gp = new oc.GProp_GProps();
      oc.BRepGProp.SurfaceProperties(s, gp, false, false);
      const sp = gp.CentreOfMass();
      const info: FlaechenInfo = { tag: e.flaeche.tags[i], typ: t, flaeche: gp.Mass(), mitte: [sp.X(), sp.Y(), sp.Z()] };
      sp.delete();
      gp.delete();
      if (t === "eben") {
        const n = norm(tupel(f.normalAt()));
        info.ebene = { ursprung: info.mitte, normale: n, xRichtung: ebenenX(n) };
      } else if (t === "zylinder" || t === "kugel" || t === "kegel") {
        const [r, gc] = localGC();
        try {
          const a = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(s)), true));
          if (t === "zylinder") {
            const z = r(a.Cylinder()), ax = r(z.Axis());
            info.achse = { punkt: pnt(r(ax.Location())), richtung: pnt(r(ax.Direction())), radius: z.Radius() };
            info.achse.bohrung = zylinderBohrung(f, info.achse.punkt, norm(info.achse.richtung));
          } else if (t === "kegel") {
            const achse = kegelAchse((u, v) => pnt(r(a.EvalD0(u, v))), a.FirstVParameter(), a.LastVParameter());
            if (achse) info.achse = achse;
          } else {
            const k = r(a.Sphere());
            info.kugel = { mitte: pnt(r(k.Location())), radius: k.Radius() };
          }
        } finally {
          gc();
        }
      }
      return info;
    });
    const kanten: KantenInfo[] = e.kante.unter.map((s, i) => {
      const k = cast(oc.TopoDS.Edge(s)) as Edge;
      const entartet = oc.BRep_Tool.Degenerated(k.wrapped) as boolean; // wie fwkern: „sonstige“, Länge 0
      const info: KantenInfo = { tag: e.kante.tags[i], typ: entartet ? "sonstige" : kantenTyp(k.geomType), laenge: entartet ? 0 : k.length, a: tupel(k.startPoint), b: tupel(k.endPoint), mitte: tupel(k.pointAt(0.5)) };
      const kreis = this.kreisVon(s);
      if (kreis) info.kreis = kreis;
      return info;
    });
    const volumen = art === "koerper" && !leer ? measureVolume(e.form as never) : 0;
    const flaeche = (art === "koerper" || art === "flaeche") && !leer ? measureArea(e.form as never) : 0;
    return { art, volumen, flaeche, min, max, gueltig, koerper, flaechen, kanten };
  }

  private messZiel(z: MessZiel): TopoShape {
    if ("punkt" in z) return makeVertex(z.punkt).wrapped;
    const e = this.eintrag(z.handle);
    return z.tag ? this.teilform(e, z.tag).s : e.form.wrapped;
  }

  op_messen({ a, b }: Anfragen["messen"]): Ergebnisse["messen"] {
    const oc = this.oc;
    const [r, gc] = localGC();
    try {
      const d = r(new oc.BRepExtrema_DistShapeShape(this.messZiel(a), this.messZiel(b)));
      if (!d.IsDone() || d.NbSolution() < 1) throw fehler("geometrie_fehlgeschlagen", "Abstand ließ sich nicht bestimmen");
      return { abstand: d.Value(), pa: pnt(r(d.PointOnShape1(1))), pb: pnt(r(d.PointOnShape2(1))) };
    } finally {
      gc();
    }
  }

  op_schreiben({ handle, format }: Anfragen["schreiben"]): Ergebnisse["schreiben"] {
    if (format && format !== "brep-text") throw fehler("nicht_unterstuetzt", `Der WASM-Kern schreibt nur brep-text, nicht ${format}`);
    const e = this.eintrag(handle);
    return { daten: new TextEncoder().encode(e.form.serialize()), format: "brep-text", flaechenTags: [...e.flaeche.tags], kantenTags: [...e.kante.tags] };
  }

  op_lesen({ daten, format, flaechenTags, kantenTags, handle }: Anfragen["lesen"]): Ergebnisse["lesen"] {
    if (format !== "brep-text") throw fehler("nicht_unterstuetzt", `Der WASM-Kern liest nur brep-text, nicht ${format}`);
    if (handle !== undefined) {
      if (!Number.isInteger(handle) || handle < 1 || handle > 0xffffffff)
        throw fehler("ungueltige_eingabe", "lesen: handle muss eine positive ganze Zahl sein", { handle });
      if (handle < this.naechsterHandle)
        throw fehler("ungueltige_eingabe", `lesen: Handle ${handle} war in dieser Sitzung schon vergeben (frei ab ${this.naechsterHandle}) – Handle-Nummern kommen nie zweimal vor`, { handle });
    }
    const zaehler = this.naechsterHandle;
    const h = this.neu(deserializeShape(new TextDecoder().decode(daten)) as AnyShape, undefined, { nummer: handle, ohneTags: true });
    const e = this.eintrag(h);
    const alle = [...(flaechenTags ?? []), ...(kantenTags ?? [])];
    // Gescheitert: nichts bleibt, auch der Zähler nicht (sonst sperrte ein abgelehntes lesen {handle} die Nummer)
    const falsch = (text: string) => (this.freigeben(h), (this.naechsterHandle = zaehler), fehler("ungueltige_eingabe", text));
    if (alle.some((t) => !Number.isInteger(t) || t <= 0)) throw falsch("Tags müssen positive ganze Zahlen sein");
    if (new Set(alle).size !== alle.length) throw falsch("Ein Tag kommt mehrfach vor – die Projektdatei ist beschädigt");
    for (const [art, tags] of [["flaeche", flaechenTags], ["kante", kantenTags]] as const) {
      if (!tags) continue;
      if (tags.length !== e[art].tags.length) throw falsch(`${tags.length} ${art === "flaeche" ? "Flächen" : "Kanten"}-Tags passen nicht zu ${e[art].tags.length} Teilformen`);
    }
    // Erst reservieren, dann fehlende Arten frisch vergeben: frische Tags dürfen nicht mit gelesenen kollidieren
    for (const t of alle) this.naechsterTag = Math.max(this.naechsterTag, t + 1);
    for (const [art, tags] of [["flaeche", flaechenTags], ["kante", kantenTags]] as const)
      e[art].tags = tags ? [...tags] : e[art].tags.map(() => this.neuerTag());
    return { handle: h };
  }

  async op_importieren({ format, daten }: Anfragen["importieren"]): Promise<Ergebnisse["importieren"]> {
    if (format === "iges") throw fehler("nicht_unterstuetzt", "IGES geht nur mit dem nativen Kern (Desktop-App) – diesem WASM-Build fehlt der IGES-Übersetzer");
    if (format !== "step" && format !== "brep") throw fehler("nicht_unterstuetzt", `Import von ${format} geht nicht`);
    const oc = this.oc;
    let form: AnyShape;
    if (format === "step") form = (await importSTEP(new Blob([daten as BlobPart]))) as AnyShape;
    else {
      if (daten.byteLength === 0) throw fehler("ungueltige_eingabe", "Die BREP-Daten sind leer.");
      form = this.brepLesen(daten);
    }
    const teile: AnyShape[] = [];
    const ex = new oc.TopExp_Explorer(form.wrapped, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    for (; ex.More(); ex.Next()) teile.push(cast(oc.TopoDS.Solid(ex.Value())) as AnyShape);
    ex.delete();
    if (teile.length === 0) teile.push(form);
    // BREP wie fwkern: erst alles prüfen, dann Handles vergeben (STEP bleibt wie bisher). 1.1 („In Körper umwandeln“ mit
    // 50 000 Flächen): ein Compound, der nur aus diesen Solids besteht, prüft BRepCheck nicht ein zweites Mal – seine
    // Teilformen sind genau die der Solids –, und das Ergebnis gilt gleich für `info` (sonst der dritte Lauf)
    if (format === "brep") {
      const nurSolids = form.wrapped.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_COMPOUND && teile[0] !== form && allesInSolids(oc, form.wrapped);
      for (const t of nurSolids ? teile : [form, ...teile]) {
        const a = new oc.BRepCheck_Analyzer(t.wrapped, true, false, false);
        const ok = a.IsValid() as boolean;
        analyseLeeren(oc, a);
        a.delete();
        if (!ok) throw fehler("geometrie_fehlgeschlagen", "Die BREP-Datei enthält ungültige Geometrie.");
      }
      return {
        koerper: teile.map((t) => {
          const h = this.neu(t);
          this.eintrag(h).gueltig = true;
          return h;
        }),
      };
    }
    return { koerper: teile.map((t) => this.neu(t)) };
  }

  // BREP-Datei: Kennung im Kopf wie fwkern – „Open CASCADE Topology“ = binär (BinTools), „CASCADE Topology“ = Text
  private brepLesen(daten: Uint8Array): AnyShape {
    const oc = this.oc;
    const kaputt = () => fehler("ungueltige_eingabe", "Die Datei ist kein lesbares BREP oder beschädigt.");
    const kopf = new TextDecoder("latin1").decode(daten.subarray(0, 4096));
    const bei = kopf.indexOf("CASCADE Topology");
    if (bei < 0) throw kaputt();
    let roh: TopoShape;
    try {
      if (bei >= 5 && kopf.slice(bei - 5, bei) === "Open ") {
        const pfad = `/fw-brep-${Date.now()}-${Math.random().toString(36).slice(2)}.bbrep`;
        oc.FS.writeFile(pfad, daten);
        try {
          roh = new oc.TopoDS_Shape();
          const bereich = new oc.Message_ProgressRange();
          const ok = oc.BinTools.Read(roh, pfad, bereich) as boolean;
          bereich.delete();
          if (!ok) throw kaputt();
        } finally {
          oc.FS.unlink(pfad);
        }
      } else {
        const text = new TextDecoder().decode(daten);
        if (!textBrepVollstaendig(text)) throw fehler("ungueltige_eingabe", "Die Datei ist kein lesbares BREP oder beschädigt (unvollständig).");
        roh = oc.BRepToolsWrapper.Read(text);
      }
    } catch (e) {
      if (e instanceof KernFehler) throw e;
      throw kaputt();
    }
    if (!roh || roh.IsNull()) throw kaputt();
    return cast(roh) as AnyShape;
  }

  async op_exportieren({ format, handles, matrizen }: Anfragen["exportieren"]): Promise<Ergebnisse["exportieren"]> {
    const oc = this.oc;
    if (format === "iges") throw fehler("nicht_unterstuetzt", "IGES geht nur mit dem nativen Kern (Desktop-App) – diesem WASM-Build fehlt der IGES-Übersetzer");
    if (format !== "step" && format !== "stl" && format !== "brep") throw fehler("nicht_unterstuetzt", `Export nach ${format} geht nicht`);
    if (handles.length === 0) throw fehler("ungueltige_eingabe", "Nichts zum Exportieren gewählt");
    if (matrizen && matrizen.length !== handles.length) throw fehler("ungueltige_eingabe", "Die Anzahl der Matrizen muss der Anzahl der Handles entsprechen.");
    const formen = handles.map((h, i) => {
      const e = this.eintrag(h);
      const m = matrizen?.[i];
      return m ? (cast(new oc.BRepBuilderAPI_Transform(e.form.wrapped, this.trsf(m), true, false).Shape()) as AnyShape) : e.form;
    });
    if (format === "step") {
      const blob = exportSTEP(formen.map((shape, i) => ({ shape, name: `Teil ${i + 1}` })) as never);
      return { daten: new Uint8Array(await blob.arrayBuffer()) };
    }
    if (format === "brep") {
      // Wie fwkern immer ein Compound (auch bei einem Handle): exportieren → importieren → exportieren bleibt bitgenau
      const alle = makeCompound(formen as never) as AnyShape;
      return { daten: new TextEncoder().encode(positiveNullen(oc.BRepToolsWrapper.Write(alle.wrapped) as string)) };
    }
    const alle = (formen.length === 1 ? formen[0] : makeCompound(formen as never)) as AnyShape & { blobSTL(o: object): Blob };
    const blob = alle.blobSTL({ binary: true, ...toleranz(alle, "export") });
    return { daten: new Uint8Array(await blob.arrayBuffer()) };
  }

  op_aufraeumen({ lebend }: Anfragen["aufraeumen"]): Ergebnisse["aufraeumen"] {
    const behalten = new Set(lebend);
    let freigegeben = 0;
    for (const h of [...this.eintraege.keys()]) if (!behalten.has(h) && this.freigeben(h)) freigegeben++;
    return { freigegeben, verbleibend: this.eintraege.size };
  }
}

// Zwei Schritte hintereinander (z. B. Prisma, dann Boolean) zu einer Historie über beide verketten
// flaechenVersetzen (F13 A4), wie fwkern: Ecken bis zu diesem Abstand (mm) liegen „in der Ebene“ der Fläche
const VERSATZ_LAGE = 1e-6;
const mmText = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString("de-DE", { maximumFractionDigits: 3 });
// „Die Fläche verschwindet – höchstens −4 mm“ (grenze unbekannt → ohne Zahl)
function versatzGrenze(abstand: number, grenze: number, tag: Tag): KernFehler {
  const text = Number.isFinite(grenze) ? `Die Fläche verschwindet – höchstens ${abstand < 0 ? "−" : "+"}${mmText(grenze)} mm` : "Die Fläche verschwindet – kleineren Abstand wählen";
  return fehler("ungueltige_eingabe", text, { tag, ...(Number.isFinite(grenze) && { grenze: Math.sign(abstand) * grenze }) });
}
// Historie ohne die Tags eines Zwischenstands (Prisma): weder als Quelle der Abbildung noch als Herkunft
export function ohneZwischenTags(h: TagHistorie, zwischen: ReadonlySet<Tag>): TagHistorie {
  return {
    abbildung: h.abbildung.filter(([t]) => !zwischen.has(t)),
    erzeugtAus: h.erzeugtAus.map(([g, q]) => [g, q.filter((t) => !zwischen.has(t))] as [Tag, Tag[]]).filter(([, q]) => q.length > 0),
  };
}
// Zylinderfläche umschließt Luft (Bohrung): die Außennormale (mit Orientierung) zeigt zur Achse – wie fwkern
function zylinderBohrung(f: Face, c0: Vec3, a: Vec3): boolean {
  const vp = f.pointOnSurface(0.5, 0.5), vn = f.normalAt();
  const p = tupel(vp), n = tupel(vn);
  vp.delete();
  vn.delete();
  const t = skalar([p[0] - c0[0], p[1] - c0[1], p[2] - c0[2]], a);
  return skalar(n, [p[0] - c0[0] - a[0] * t, p[1] - c0[1] - a[1] * t, p[2] - c0[2] - a[2] * t]) < 0;
}
// Schale innen: die Wand muss kleiner als die halbe kleinste Hüllmaß-Dicke sein (wie fwkern)
function schaleGrenze(min: Vec3, max: Vec3, dicke: number): void {
  const duenn = Math.min(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  if (dicke >= duenn / 2 - 1e-9) throw fehler("ungueltige_eingabe", `Wand zu dick – höchstens ${mmText(duenn / 2)} mm (halbe kleinste Dicke)`, { grenze: duenn / 2 });
}

export function verketten(h1: TagHistorie, h2: TagHistorie): TagHistorie {
  const weiter = new Map(h2.abbildung);
  const nach = (t: Tag) => weiter.get(t) ?? [];
  const zwischen = new Set<Tag>(); // Tags, die nur im Zwischenstand existierten
  for (const [, ts] of h1.abbildung) for (const t of ts) zwischen.add(t);
  for (const [g] of h1.erzeugtAus) zwischen.add(g);
  const abbildung = new Map<Tag, Tag[]>();
  for (const [t, ts] of h1.abbildung) abbildung.set(t, [...new Set(ts.flatMap(nach))]);
  for (const [t, ts] of h2.abbildung) if (!zwischen.has(t) && !abbildung.has(t)) abbildung.set(t, ts);
  const herkunft1 = new Map(h1.erzeugtAus);
  const erzeugt = new Map<Tag, Set<Tag>>();
  const dazu = (g: Tag, q: Tag[]) => {
    const s = erzeugt.get(g) ?? new Set<Tag>();
    for (const x of q) for (const y of herkunft1.get(x) ?? [x]) s.add(y); // Zwischen-Tag → seine Herkunft
    erzeugt.set(g, s);
  };
  for (const [g, q] of h1.erzeugtAus) for (const g2 of nach(g)) dazu(g2, q);
  for (const [g, q] of h2.erzeugtAus) dazu(g, q);
  return { abbildung: [...abbildung], erzeugtAus: [...erzeugt].map(([g, q]) => [g, [...q]]) };
}

// BRepTools schreibt 17 Stellen (exakt), beim Lesen neu berechnete Ebenen-Richtungen tragen aber oft −0 statt 0 – ohne
// Angleichen wäre exportieren → importieren → exportieren nicht bytegleich (wie fwkern, io.cpp positiveZeros)
export function positiveNullen(text: string): string {
  return text.replace(/(^|\s)-0(?=\s|$)/g, (_, vor: string) => `${vor}0`);
}

// Text-BREP vor dem Lesen auf Vollständigkeit prüfen (wie fwkern textBrepComplete): BRepTools::Read hängt bei manchen
// abgeschnittenen Dateien. „TShapes N“ steht zuletzt, jede Teilform endet mit genau einer Zeile auf „*“, danach die
// Wurzel „+k o“ (auch -, i, e).
export function textBrepVollstaendig(text: string): boolean {
  const kopf = text.lastIndexOf("\nTShapes ");
  if (kopf < 0) return false;
  const zeilen = text.slice(kopf + 1).split("\n").map((z) => z.trimEnd()).filter((z) => z.length > 0);
  const n = Number(zeilen[0].slice(8).trim());
  if (!Number.isInteger(n) || n < 1) return false;
  const listen = zeilen.slice(1).filter((z) => z.endsWith("*")).length;
  // Wurzel: Orientierung (+ vorwärts, - rückwärts, i innen, e außen), Index 1…N, Ortsindex – Trennung beliebig
  const wurzel = /^[+\-ie](\d+)\s+(\d+)$/.exec(zeilen[zeilen.length - 1] ?? "");
  return listen === n && !!wurzel && Number(wurzel[1]) >= 1 && Number(wurzel[1]) <= n;
}

// Toleranz wie Plasticity (pk.node): relativ zur Hüllquader-Diagonale, auf eine Zweierpotenz gerundet
export function toleranz(form: AnyShape, q: Qualitaet) {
  const box = form.boundingBox;
  const d = Math.hypot(box.width, box.height, box.depth);
  box.delete();
  const massstab = 2 ** Math.floor(Math.log2(Math.max(d, 1e-6)));
  const rel = q === "vorschau" ? 0.002 : q === "anzeige" ? 0.0005 : 0.0002;
  if (!["vorschau", "anzeige", "export", "fein", "sehrFein"].includes(q)) throw fehler("ungueltige_eingabe", "Unbekannte Netzqualität.");
  const t = Math.min(100, Math.max(1e-5, rel * massstab));
  // Export-Feinheit (F13 D4): fein höchstens 0,01 mm und 5°, sehr fein höchstens 0,002 mm und 3°
  const tolerance = q === "fein" ? Math.min(t, 0.01) : q === "sehrFein" ? Math.min(t, 0.002) : t;
  const grad = q === "sehrFein" ? 3 : q === "fein" ? 5 : q === "export" ? 8 : 12;
  return { tolerance, angularTolerance: (grad * Math.PI) / 180 };
}

// gp_Cone ist im WASM-Build nicht gebunden: Achse, Radius und Halbwinkel aus vier Flächenpunkten.
// OpenCascade parametrisiert den Kegel als P(u,v) = O + (R + v·sin α)·(cos u·X + sin u·Y) + v·cos α·Z
// (v = Weg längs der Mantellinie) – die Mitte zweier gegenüberliegender Punkte liegt also auf der Achse.
// Gemessen wird in der Mitte des v-Bereichs der Fläche: dort ist der Radius sicher nicht 0 (die Spitze liegt
// höchstens am Rand), und die Radialrichtung gibt das Vorzeichen des Winkels auch für den Kegelteil hinter
// der Spitze richtig an. `punkt` ist darum der Achsenpunkt dieser Mitte, nicht O wie in fwkern.
export function kegelAchse(p: (u: number, v: number) => Vec3, v0: number, v1: number): FlaechenInfo["achse"] | undefined {
  const mitte = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const v = Number.isFinite(v0 + v1) ? (v0 + v1) / 2 : 0;
  const a0 = p(0, v), a1 = p(0, v + 1);
  const m0 = mitte(a0, p(Math.PI, v)), m1 = mitte(a1, p(Math.PI, v + 1));
  const z = minus(m1, m0), cos = Math.hypot(...z); // = cos α, positiv, weil |α| < 90°
  const radial = minus(a0, m0), radius = Math.hypot(...radial);
  if (!(cos > 1e-9) || !(radius > 1e-9)) return undefined;
  const sin = skalar(minus(a1, a0), radial) / radius; // Mantellinie auf die Radialrichtung projiziert
  return { punkt: m0, richtung: [z[0] / cos, z[1] / cos, z[2] / cos], radius, halbwinkel: (Math.atan2(sin, cos) * 180) / Math.PI };
}

function flaechenTyp(t: string): FlaechenTyp {
  return ({ PLANE: "eben", CYLINDRE: "zylinder", CONE: "kegel", SPHERE: "kugel", TORUS: "torus", BSPLINE_SURFACE: "bspline", BEZIER_SURFACE: "bspline" } as Record<string, FlaechenTyp>)[t] ?? "sonstige";
}

function kantenTyp(t: string): KantenTyp {
  return ({ LINE: "linie", CIRCLE: "kreis", ELLIPSE: "ellipse", BSPLINE_CURVE: "bspline", BEZIER_CURVE: "bspline" } as Record<string, KantenTyp>)[t] ?? "sonstige";
}

export type { Ebene };
