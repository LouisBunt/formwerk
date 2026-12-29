// 3D-Ansicht 2.0: reine three.js-Schicht ohne App-Logik.
// - Kamera: camera-controls, Z oben; mittlere Taste dreht, Umschalt+Mitte schiebt, Rad zoomt zum Cursor;
//   links bleibt frei für Auswahl und Befehle.
// - Objekte: ein Mesh je Körper (Platzierung als Matrix), Kanten als Fat Lines, Kurven als Fat Lines,
//   Regionen als halbtransparente Flächen. Flächen haben eigene Eckpunkte → Flächentönung per Eckpunktfarbe.
// - Hervorhebung (farben.ts): Hover und Auswahl eines ganzen Körpers nur über Uniforms (Material je Körper,
//   Kantenfarbe), der Farbpuffer nur für Flächen; dazu der Umriss (umriss.ts). Farben aus `--ansicht-*`.
// - Treffer: Flächen per BVH-Strahl, Kanten/Kurven per Bildschirmabstand (Pixel), Bett/Ebene als Rückfall.
// - Fernsteuerung: Kamera lesen/setzen und Bilder in beliebiger Größe (bildAufnehmen) – mit eigener Kamera,
//   die sichtbare bleibt, wie sie ist.
// - Konstruktionsebenen: halbtransparentes Rechteck (Füllung 10 %, Rahmen 70 %, --ansicht-ebene) mit Namen,
//   verwaist gestrichelt; der Rahmen ist auf 6 px pickbar (vor Körpern, wenn er davor liegt), die Füllung nur dort, wo
//   kein Körper und keine Region liegt.
// - unendliches Raster am Boden statt Druckbett (raster.ts, Shader), Lineal oben und links (lineal.ts, gezeichnet
//   von Lineal.tsx aus dem Signal `lineal`), Ortho-Kamera (Ziel, Blickrichtung und Maßstab am Ziel bleiben; gezoomt
//   wird über camera.zoom). Picking, Gizmo, Fang-Verdeckung (paralleler Strahl) und Bilder für den MCP gelten für beide
//   Projektionen.
// Die Bindung (bindung2.ts) füttert sie aus den Signals und reagiert auf onZeigen/onKlick.

import CameraControls from "camera-controls";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { ViewHelper } from "three/addons/helpers/ViewHelper.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
import { bildGezeichnet } from "../../diagnose/leistung.ts";
import { type AnsichtFarben, farbenAusCss, gleicheFarben, type Hover, hoverArt, type HoverArt, hoverZiel, KANTEN_BREITE, KoerperFaerbung, STANDARD_FARBEN, type Ton } from "./farben.ts";
import { DirektGriffe, type DirektArt, type DirektZiel, istDirekt } from "./direktgriffe.ts";
import { Gizmo, type GriffArt } from "./gizmo.ts";
import type { PruefbildZugang } from "./pruefbild.ts";
import { EBENE_UMRISS, Umriss, type UmrissStand } from "./umriss.ts";
import { GROB_AB, GROB_PX, grobIndizes } from "./detailstufe.ts";
import { GRENZE_ACHSE, zugRohwert } from "./zugmathe.ts";
import { gleicherStand, type LinealStand, linealStand, orthoHoehe, perspektivAbstand } from "./lineal.ts";
import { Schnittkappe } from "./schnittkappe.ts";
import { bereichAusHuellen, ersterUnterhalb, gleicherBereich, oberhalb, type SchnittBereich, strahlAufSchnitt } from "./schnitt.ts";
import { rasterFarbenSetzen, rasterNachfuehren, rasterNetz, rasterStufe, sichtTiefe } from "./raster.ts";
import { FreiformOverlay, type FreiformOverlayDaten } from "./freiform-anzeige.ts";

export const RAND_ALLES = 1.4; // Rahmung „Alles zeigen“ (Blender)
export const RAND_AUSWAHL = 1.1; // Rahmung F „Auswahl zeigen“
import { type KameraAktion, kameraTasten, mausBelegung, mausPreset, radEingriff, radFaktor, rechtsFuerKamera, zielAufTiefe, zoomZumPunkt } from "./navigation.ts";
import type { VerbundKarte, ZeigerMod } from "../../befehle/rahmen.ts";
import type { Ebene, Matrix4, Netz, Tag, Vec3 } from "../../kern2/protokoll.ts";
import type { HilfsLinie, VorschauStil } from "../hilfen.ts";
import type { AuswahlModus } from "../zustand.ts";
import { tr } from "../../sprache/sprache.ts";

CameraControls.install({ THREE });
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

// Alle Farben kommen als Tokens der Farbwelt (farben.ts, farbenSetzen)
let ansichtZaehler = 0;
const LEERE = 0x080a0d; // bis die Farbwelt (--ansicht-hintergrund) gelesen ist
// Ortho: die Kamera steht so weit zurück, dass Nah- und Fernebene nichts abschneiden; der Maßstab kommt aus
// der Frustumhöhe, nicht aus dem Abstand
const ORTHO_ABSTAND = 6000;
const MAX_ABSTAND = 100_000; // mm – weitester Kameraabstand (100 m), auch als kleinster Ortho-Zoom
export const LEERE_SZENE = 100; // mm: eine leere Szene zeigt 20 × 20 cm um den Ursprung

export type TrefferArt = "koerper" | "kurve" | "region" | "ebene" | "bett" | "leer";
export interface Treffer {
  art: TrefferArt;
  objekt?: string;
  flaeche?: Tag;
  kante?: Tag;
  p: Vec3; // getroffener Punkt (oder Punkt auf der Konstruktionsebene)
  normale?: Vec3;
  strahl: { ursprung: Vec3; richtung: Vec3 };
  bildschirm: { x: number; y: number }; // Fensterkoordinaten
  // Bewegung (Ziehen, G): Punkt auf der Zugebene bzw. der gesperrten Achse; fehlt, wenn der Strahl ihn nicht bestimmt
  roh?: Vec3;
  ebene?: Ebene; // Treffer auf einer Ebene (Bett/Zeichenebene, Konstruktionsebene) – Raster in ihren Koordinaten
  mod?: ZeigerMod; // Umschalt (fein), Strg (frei), Alt beim Ereignis
}

// Zeiger-Automat: ab ZUG_SCHWELLE Pixeln fragt die Ansicht die Bindung, was der Druck
// ist – Zug (Befehl transform.ziehen), Rechteck-Auswahl oder weiter ein Klick (Punktfrage: Loslassen beantwortet sie).
// Keine Zeitschwelle: ein langsamer Klick bleibt ein Klick.
export const ZUG_SCHWELLE = 4;
type DruckPhase = "offen" | "zug" | "rechteck" | "klick" | "kamera" | "verbraucht";
export type ZugEntscheidung = "zug" | "rechteck" | "klick" | "kamera"; // kamera: linke Taste dreht die Ansicht (Maus-Preset „einfach“)
export interface ZugStart {
  art: "koerper" | "griff";
  griff?: GriffArt | DirektArt; // auch Wandpfeil und Kantengriff
  treffer: Treffer; // beim Drücken
  mod: ZeigerMod;
}
// Dauer der Zug-Auswertung je Bild (Treffer → Bindung → Befehl → Anzeige), ms – über die Bilder des letzten Zugs
// (jeder Zug beginnt neu) – für den Leistungstest
export interface ZugMessung {
  anzahl: number;
  median: number;
  p95: number;
  max: number;
}
// Was die Vorschau-Liste gerade zeigt – für Tests
export interface VorschauDiagnose {
  anzahl: number;
  matrizen: Matrix4[];
  stile: VorschauStil[];
  ausgeblendet: string[]; // ausgeblendete Originale (Liste und Einzelweg)
}

export type Voreinstellung = "iso" | "vorne" | "hinten" | "links" | "rechts" | "oben" | "unten";
// Von der Mitte zur Kamera; oben/unten minimal schräg, damit Z oben bleibt und die Ansicht nicht kippt
const RICHTUNG: Readonly<Record<Voreinstellung, Vec3>> = { iso: [1, -1.3, 1], vorne: [0, -1, 0], hinten: [0, 1, 0], links: [-1, 0, 0], rechts: [1, 0, 0], oben: [0, -0.0001, 1], unten: [0, -0.0001, -1] };
const VOREINSTELLUNGEN = Object.keys(RICHTUNG) as Voreinstellung[];
const RASTER: readonly [Voreinstellung, string][] = [["iso", tr("Iso")], ["vorne", tr("Vorne")], ["oben", tr("Oben")], ["rechts", tr("Rechts")]];

export interface KameraStand {
  position: Vec3;
  ziel: Vec3;
  oben: Vec3; // Bildschirm-oben in Welt
  fov: number; // Grad, senkrecht
  ansicht?: Voreinstellung; // nur wenn die Kamera genau so blickt
}
export type Einpassen = boolean | readonly string[]; // true: alles Sichtbare, Liste: diese Objekte
export interface BildOptionen {
  breite: number;
  hoehe: number;
  ansicht?: "aktuell" | Voreinstellung | "raster"; // raster: iso, vorne, oben, rechts als 2 × 2
  einpassen?: Einpassen;
  bett?: boolean; // Boden-Raster im Bild, Standard true (Feldname aus dem Fern-Protokoll)
  wuerfel?: boolean; // Ansichtswürfel, Standard false
}

export interface Hervorhebung {
  objekte: Set<string>;
  flaechen: Map<string, Set<Tag>>; // Objekt → Flächen-Tags
  kanten: Map<string, Set<Tag>>;
}

interface KoerperDarstellung {
  art: "koerper";
  gruppe: THREE.Group;
  mesh: THREE.Mesh;
  kanten: LineSegments2;
  netz: Netz;
  flaechenEcken: Map<Tag, [number, number]>; // Tag → Eckpunkt-Bereich [von, bis)
  kantenPolylinien: Map<Tag, Float32Array>; // lokal
  faerbung: KoerperFaerbung; // Ton (Uniforms) und Flächenfarben (Puffer)
  netzkoerper?: true; // Objektart „netz“: ohne Flächen/Kanten-Tags, nur als Ganzes wählbar
  huelle?: "quader" | "konvex"; // 1.1: als Hüllkörper gezeigt (wie ein Netzkörper nur als Ganzes wählbar)
  geteilt: GeteiltesNetz; // 1.1: Puffer und BVH gemeinsam mit allen Körpern desselben Netzes (gleiches Handle)
  kantenDa: boolean; // hat Kantenlinien (sonst bleiben sie unsichtbar, auch nach dem Größen-Culling)
  grob?: THREE.Mesh | null; // 1.1: grobe Detailstufe (gleiche Puffer, wenige Dreiecke) – erst gebaut, wenn gebraucht; null = keine
}

// 1.1 Baugruppen: was Körper mit demselben Netz (gleiches Handle, z. B. 600 gleiche Schrauben) teilen – Punkte, Normalen,
// Dreiecke, BVH (an einem eigenen Träger, der nie gezeichnet wird) und die Kantenlinien. Je Körper bleiben nur der
// Farbpuffer (Flächen-Hover und -Auswahl) und die Materialien. Entsorgt wird mit dem letzten Nutzer (geteiltesFreigeben).
interface GeteiltesNetz {
  netz: Netz;
  traeger: THREE.BufferGeometry;
  flaechenEcken: Map<Tag, [number, number]>;
  kanten: LineSegmentsGeometry;
  kantenQuelle: Float32Array | undefined; // die übergebenen Kantenstrecken (andere → eigenes Teilen)
  nutzer: number;
  grobIndex?: THREE.BufferAttribute | null; // grobe Detailstufe: Dreiecke über dieselben Ecken (Ecken-Raster)
  hochgeladen: boolean; // Punkte und Normalen liegen auf der GPU (three.js hat sie für einen Körper hochgeladen)
}
// Detailstufe (1.1): grobe Stufe kleiner Körper – detailstufe.ts
// Größen-Culling (1.1): Körper, die im Bild kleiner sind, zeichnen kein Netz bzw. keine Kanten (Radius der Hüllkugel in px)
export const KLEIN_OHNE_NETZ_PX = 0.75;
export const KLEIN_OHNE_KANTEN_PX = 6;
export const KLEIN_AUSWAHL = 100; // so viele gewählte Körper bleiben vom Culling ausgenommen
interface LinienDarstellung {
  art: "kurve" | "region";
  gruppe: THREE.Group;
  linie: LineSegments2;
  flaeche?: THREE.Mesh;
  polylinien: Float32Array[];
  tags?: (Tag | undefined)[]; // je Polylinie (Skizzen: Element-Nummer → Treffer.kante)
  skizze?: { aktiv: boolean }; // im Skizzenmodus vorn und je Element eingefärbt (keine Tönung als Ganzes)
}

// Skizze in der Ansicht: je Element die Polylinie (Welt) mit Zustand; aktiv = im Skizzenmodus (vorn, ohne
// Tiefentest, Farben nach Bestimmtheit), sonst wie eine Kurve
export interface SkizzenAnzeige {
  elemente: { n: Tag; punkte: Float32Array; hilfs: boolean; ton: "frei" | "fest" | "konflikt" }[];
  aktiv: boolean;
  gewaehlt?: ReadonlySet<Tag>;
  hervor?: ReadonlySet<Tag>; // Beteiligte des überfahrenen Bedingungssymbols (Hover-Farbe, breiter)
}
interface EbenenDarstellung {
  art: "ebene";
  gruppe: THREE.Group;
  ebenenFlaeche: THREE.Mesh;
  rahmen: LineSegments2;
  ecken: Vec3[]; // Welt (Szenenstand), gegen den Uhrzeigersinn ab (−x, −y)
  ebene: Ebene;
  name: HTMLDivElement;
  schluessel: string; // gleiche Daten: nichts neu bauen
}
type Darstellung = KoerperDarstellung | LinienDarstellung | EbenenDarstellung;
// Was eine Konstruktionsebene zum Zeichnen braucht (bindung2.ts aus app/ebenen.ts)
export interface EbenenBild {
  name: string;
  ebene: Ebene;
  mitte: Vec3;
  groesse: number;
  verwaist?: string; // Grund – gestrichelter Rahmen, Tooltip am Namen
}

// Für Tests und Fernsteuerung (Testschnittstelle): was die Ansicht gerade hervorhebt
export interface AnsichtDiagnose {
  modus: AuswahlModus;
  hover: { objekt: string; art: HoverArt; tag?: Tag } | null;
  getoent: Record<string, Exclude<Ton, null>>; // Körper mit Ton (Hover/Auswahl als Ganzes)
  cursor: string;
  farbUploads: number; // echte Uploads der Eckpunkt-Farbpuffer seit dem Start (three.js onUpload)
  umriss: UmrissStand;
  gizmo: boolean;
  zug: ZugMessung & { laeuft: boolean };
  vorschau: VorschauDiagnose;
  netzkoerper?: { id: string; dreiecke: number; kanten: number; matrix: Matrix4 }[]; // gezeichnete Netzkörper, Matrix wie gezeigt
  ebenen?: { id: string; ecken: Vec3[]; verwaist: boolean; sichtbar: boolean }[]; // gezeichnete Konstruktionsebenen (Welt)
  // 1.1 Baugruppen: gezeichnete Körper, gemeinsame Netze (Puffer je Handle), im letzten Bild ohne Netz bzw. ohne Kanten
  // (Größen-Culling) und die als Hüllkörper gezeigten
  baugruppe?: { koerper: number; geteilteNetze: number; ohneNetz: number; ohneKanten: number; grob: number; huellen: { id: string; art: "quader" | "konvex"; dreiecke: number }[] };
  // gezeichnete Skizzen (aktiv = vorn, nach Bestimmtheit gefärbt; Farben 0xRRGGBB je Linie) und das
  // hervorgehobene Teilstück beim Trimmen (Punkte, Farbe)
  skizzen?: { id: string; aktiv: boolean; elemente: number; farben: number[]; sichtbar: boolean }[];
  trimm?: { punkte: number; stuecke: number; farbe: number } | null; // stuecke: hervorgehobene Teilstücke (Strich)
  // Raster (Linien an/aus, Achsen immer), Stufe am Ziel in mm, Projektion
  raster?: { linien: boolean; achsen: boolean; schritt: number };
  ortho?: boolean;
  // Wandpfeil (Mitte des Pfeils) und Kantengriff (Raute), wenn sichtbar
  direkt?: { wand: Vec3 | null; kante: Vec3 | null };
  // Instanz der Ansicht (bleibt beim Wechsel der Anordnung gleich), Leerfarbe der 3D-Fläche und gelesene Farb-Tokens
  id?: number;
  leere?: number;
  farben?: AnsichtFarben;
  // Schnittregler – Höhe der Schnittebene (null = aus), Zahl der gezeichneten Schnittflächen, Höhenbereich der Körper
  schnitt?: { z: number | null; deckel: number; bereich: SchnittBereich | null };
}

type SchnittHit = THREE.Intersection & { kappe?: true }; // kappe: Treffer auf der Schnittfläche (kein Dreieck)
const v3 = (v: THREE.Vector3): Vec3 => [v.x + 0, v.y + 0, v.z + 0]; // −0 → 0
const gleicherVerbund = (a: VerbundKarte, b: VerbundKarte) => a === b || (a.size === b.size && [...a].every(([id, m]) => { const n = b.get(id); return !!n && n.length === m.length && m.every((x, i) => x === n[i]); }));
const EINS: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const OBEN_FREI = 48; // px oben in der Ansicht: Leisten für Auswahl-Modus und Ansichten (App2.tsx .hud2) – keine Ebenen-Namen

// RGBA (Zeilen von oben) → PNG; im Raster mit Namen je Kachel
async function pngKodieren(rgba: Uint8ClampedArray<ArrayBuffer>, b: number, h: number, beschriftung: readonly { name: string; x: number; y: number; w: number; h: number }[]): Promise<Uint8Array> {
  const leinwand = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(b, h) : Object.assign(document.createElement("canvas"), { width: b, height: h });
  const ctx = leinwand.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error(tr("Kein 2D-Kontext für das PNG"));
  ctx.putImageData(new ImageData(rgba, b, h), 0, 0);
  if (beschriftung.length) {
    ctx.fillStyle = "#3a434f"; // Trennlinien wie der Bettrand
    for (const t of beschriftung) {
      if (t.x > 0) ctx.fillRect(t.x, t.y, 1, t.h);
      if (t.y > 0) ctx.fillRect(t.x, t.y, t.w, 1);
    }
    ctx.font = "600 13px 'IBM Plex Sans', sans-serif";
    ctx.fillStyle = "rgba(205, 211, 220, 0.9)";
    for (const t of beschriftung) ctx.fillText(t.name, t.x + 10, t.y + 20);
  }
  const blob =
    leinwand instanceof HTMLCanvasElement
      ? await new Promise<Blob>((ok, nein) => leinwand.toBlob((x) => (x ? ok(x) : nein(new Error(tr("PNG ließ sich nicht erzeugen")))), "image/png"))
      : await leinwand.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}

function segmente(polylinien: Float32Array[]): number[] {
  const s: number[] = [];
  for (const p of polylinien) for (let i = 0; i + 5 < p.length; i += 3) s.push(p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]);
  return s;
}

export class Ansicht2 {
  onZeigen?: (t: Treffer) => void;
  onKlick?: (t: Treffer, mod: { umschalt: boolean; strg: boolean; doppelt: boolean }) => void;
  onRechteck?: (a: { x: number; y: number }, b: { x: number; y: number }, mod: { umschalt: boolean; strg: boolean }) => void;
  // Zeiger-Automat: Entscheidung ab 4 px, Ende (Treffer synchron aus dem Loslassen), Abbruch (rechte Taste,
  // pointercancel, Capture verloren, Fenster ohne Fokus), Klick ohne Zug auf einen Griff, Rechtsklick ohne Zug
  onZugStart?: (z: ZugStart) => ZugEntscheidung;
  onZugEnde?: (t: Treffer, mod: ZeigerMod) => void;
  onZugAbbruch?: () => void;
  onGriffKlick?: (g: GriffArt | DirektArt) => void;
  onKontext?: (t: Treffer, x: number, y: number) => void;
  onVerlassen?: () => void; // Maus verlässt die Ansicht
  ebene: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }; // für Treffer ins Leere
  kameraBewegt = false; // Kamerafahrt läuft (E2E wartet darauf, bevor es klickt)
  private bildNr = 0; // fertig gezeichnete Bilder – Greifer, Kamerafahrt und Hover gelten erst ab dem nächsten Bild
  // Welche Ansicht wie viele Bilder gezeichnet hat (untaetig der Testschnittstelle)
  get bildStand(): { ansicht: number; bild: number } {
    return { ansicht: this.ansichtNr, bild: this.bildNr };
  }
  // Greifen und Verschieben: im Körper-Modus ganzer Körper, Achsen-Pfeile am
  // gewählten Objekt. Gezogen wird im Befehlsrahmen (ziehen.ts): die Ansicht entscheidet nur, was ein Druck ist, und
  // liefert während einer Bewegung Punkte auf der Zugebene; angezeigt wird über Matrizen (anzeigeLagenSetzen).
  // Der Modus entscheidet auch, was Hover meint (farben.ts hoverZiel) und ob Kanten bevorzugt werden; ein Wechsel
  // bewertet Hover und Cursor an der stehenden Maus neu (sonst bliebe „ganz“ getönt, bis sich die Maus bewegt).
  get modus(): AuswahlModus {
    return this.modusWert;
  }
  set modus(v: AuswahlModus) {
    if (v === this.modusWert) return;
    this.modusWert = v;
    this.hoverNeu();
  }
  ziehbar: string[] = []; // Gizmo: gewählte (bzw. gezogene) verschiebbare Objekte mit ihren Druckhilfen
  get gesperrt(): ReadonlySet<string> {
    return this.gesperrtWert;
  }
  set gesperrt(v: ReadonlySet<string>) {
    this.gesperrtWert = v; // gesperrte Objekte: nicht ziehbar, Cursor „not-allowed“
    this.hoverNeu();
  }
  // Während eines Befehls ist das Gizmo nicht greifbar; sichtbar bleibt es, solange ein transform.* läuft (es folgt
  // dann der Vorschau). Die Bindung setzt beides, sobald `aktiv` wechselt.
  get befehlAktiv() {
    return this.befehlLaeuft;
  }
  set befehlAktiv(v: boolean) {
    if (v !== this.befehlLaeuft) this.hoverNeu(); // Cursor: während eines Befehls kein „grab“
    this.befehlLaeuft = v;
  }
  transformAktiv = false;
  achse: { ursprung: Vec3; richtung: Vec3 } | null = null; // Ziehen entlang einer Achse
  // Bewegung (Ziehen, G): Punkte auf dieser Ebene bzw. – mit `achse` – auf der Achse; Hover steht still
  zugEbene: Ebene | null = null;
  ignorieren: ReadonlySet<string> = new Set(); // vom Strahl übergangen (gezogene Objekte: kein Selbsttreffer)
  // Gruppen als Einheit (szene.verbundKarte, gefüllt von den Gruppen): Hover tönt alle Mitglieder
  get verbund(): VerbundKarte {
    return this.verbundKarte;
  }
  set verbund(v: VerbundKarte) {
    if (gleicherVerbund(v, this.verbundKarte)) return;
    this.verbundKarte = v;
    const h = this.hover;
    this.hover = {};
    this.hoverSetzen(h); // Mitglieder neu bestimmen
  }

  private renderer: THREE.WebGLRenderer;
  private szene = new THREE.Scene();
  private kameraP = new THREE.PerspectiveCamera(35, 1, 0.1, 20000);
  private kameraO = new THREE.OrthographicCamera(-100, 100, 100, -100, 1, 40000);
  private orthoWert = false;
  // Die gerade gezeichnete Kamera (perspektivisch oder orthografisch)
  private get kamera(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    return this.orthoWert ? this.kameraO : this.kameraP;
  }
  // Was das Lineal und die Statusleiste zuletzt bekamen (nur bei Änderung neu gesetzt)
  onLineal?: (l: LinealStand | null) => void;
  onKamera?: () => void; // Kamera oder Größe geändert (Maß-Etiketten neu projizieren)
  onRasterSchritt?: (mm: number) => void;
  private linealZuletzt: LinealStand | null = null;
  private rasterSchrittZuletzt = 0;
  private rasterLinien = true;
  private steuerung: CameraControls;
  private ansichtsWuerfel: ViewHelper;
  private uhr = new THREE.Timer(); // Clock ist seit r183 veraltet
  private container: HTMLElement;
  private linienMaterialien: LineMaterial[] = [];
  private objekte = new Map<string, Darstellung>();
  private objektGruppe = new THREE.Group();
  private bett = new THREE.Group(); // Boden: das Raster – Name bleibt für BildOptionen.bett
  private raster = rasterNetz({ fein: STANDARD_FARBEN.rasterFein, grob: STANDARD_FARBEN.rasterGrob, achseX: STANDARD_FARBEN.achseX, achseY: STANDARD_FARBEN.achseY });
  private hilfen = new THREE.Group();
  private vorschau = new THREE.Group();
  private ausgeblendet: string | null = null;
  private hervorhebung: Hervorhebung = { objekte: new Set(), flaechen: new Map(), kanten: new Map() };
  private hover: Hover = {};
  private hoverGanz = new Set<string>(); // als Ganzes überfahren (mit Verbund-Mitgliedern)
  private verbundKarte: VerbundKarte = new Map();
  private farben: AnsichtFarben = { ...STANDARD_FARBEN };
  private readonly ansichtNr = ++ansichtZaehler; // dieselbe Zahl = dieselbe Ansicht (Anordnungswechsel hängt nicht neu ein)
  private fuellLicht!: THREE.DirectionalLight; // Fülllicht (Token --ansicht-licht, -staerke)
  private farbStand = 0; // zählt farbenSetzen – die Färbungen vergleichen ihn
  private umriss = new Umriss();
  private farbUploads = 0;
  private hoverKante: LineSegments2;
  private auswahlKanten: LineSegments2;
  private fangLinien = new THREE.Group(); // gestrichelte Hilfslinien vom Merkpunkt in Achsfarbe
  private bildRahmen: DOMRect | null = null; // Lage der Leinwand, je Bild einmal gelesen (projizieren je Fangpunkt)
  private raycaster = new THREE.Raycaster();
  private letzteBewegung: PointerEvent | null = null;
  private letzterZeiger: PointerEvent | null = null; // bleibt nach dem Auswerten (hoverNeu)
  private modusWert: AuswahlModus = "koerper";
  private gesperrtWert: ReadonlySet<string> = new Set();
  // Ein Druck der linken (Auswahl, Zug) oder rechten Taste (Kontext), vom Drücken bis zum Loslassen. `phase`: offen
  // (noch Klick), zug (Befehl transform.ziehen läuft, Bindung entschied), rechteck, klick (Punktfrage: Loslassen
  // beantwortet sie trotz Wackeln), kamera (Ziehen im Leeren dreht die Ansicht: kein Klick, kein Rechteck), verbraucht
  // (Würfel, abgebrochener Zug: das Loslassen tut nichts mehr)
  private druck: {
    zeiger: number; // pointerId – andere Zeiger (zweiter Finger, Stift) zählen nicht
    knopf: number;
    x: number;
    y: number;
    griff: GriffArt | DirektArt | null;
    t0: Treffer | null;
    mod: ZeigerMod;
    phase: DruckPhase;
    vorher?: { x: number; y: number }; // kamera: Zeigerstelle beim letzten Drehschritt
  } | null = null;
  private rechteck: HTMLDivElement;
  private umschalt = false;
  private strg = false;
  private alt = false;
  private beendet = false;
  private befehlLaeuft = false;
  private gizmo = new Gizmo();
  private direkt = new DirektGriffe(); // Wandpfeil, Kantengriff
  private freiformOverlay = new FreiformOverlay(); // 1.6: Kontrollkäfig, Crease-Kanten & 3D-Pinselring
  zeigerAufDirekt: DirektArt | null = null; // Hover über einem direkten Griff (die Bindung hält ihn dann fest)
  // Szenenstand je Objekt, wie ihn die Bindung zuletzt gesetzt hat, und die Anzeige-Lagen darüber (Ziehen, wartende
  // Übernahmen): gezeigt wird die Anzeige-Lage, sonst der Szenenstand
  private szeneLagen = new Map<string, Matrix4>();
  private anzeigeLagen = new Map<string, Matrix4>();
  private ausgeblendetListe = new Set<string>(); // Originale, die die Vorschau-Liste ersetzt
  private vorschauListeGruppe = new THREE.Group();
  // Schnittregler: Höhe der Schnittebene in mm oder null; die Kappe schneidet und schließt die Schnittfläche
  private kappe = new Schnittkappe();
  private schnittZ: number | null = null;
  private schnittWar = false;
  private schnittPausiert = false; // bildAufnehmen: Bilder zeigen nie einen Schnitt
  private bereichZuletzt: SchnittBereich | null = null;
  onZBereich?: (b: SchnittBereich | null) => void; // Höhenbereich der sichtbaren Körper und Netze hat sich geändert
  private vorschauEintraege: { netz: Netz; stil: VorschauStil; gruppe: THREE.Group; mesh: THREE.Mesh; kanten: LineSegments2; matrix: Matrix4 | null }[] = [];
  private achsLinie: LineSegments2;
  private sektorLinie: LineSegments2; // Drehen: Sektor in der Achsfarbe
  private zugZeiten = new Float64Array(240); // Ring: Auswertung je Zug-Bild (ms)
  private zugPos = 0;
  private zugVoll = false;
  private groessenWaechter: ResizeObserver;
  // Umschalt (fein), Strg (frei), Alt: aus der Tastatur und aus jedem Zeigerereignis. Ändert sich Umschalt oder Strg
  // während einer Bewegung, wertet die Ansicht die stehende Maus sofort neu aus – „fein“ ohne Mausbewegung, ohne Sprung.
  private modTaste = (e: KeyboardEvent) => {
    const an = e.type === "keydown";
    if (e.key === "Shift") {
      if (this.umschalt === an) return;
      this.umschalt = an;
      this.mausBelegen();
    } else if (e.key === "Control" || e.key === "Meta") {
      if (this.strg === an) return;
      this.strg = an;
      this.mausBelegen(); // Strg+Mitte zoomt (Formwerk/Blender)
    } else if (e.key === "Alt") {
      if (this.alt !== an) {
        this.alt = an;
        this.mausBelegen(); // Alt+Rechts zoomt (Plasticity)
      }
      return;
    } else return;
    if (this.bewegungLaeuft()) this.neuAuswerten();
  };
  // Fenster verliert den Fokus (Alt+Tab mit gedrückter Taste): das Loslassen käme nie an – weder das der Maus noch
  // das von Umschalt (Alt+Umschalt+Tab). Sonst bliebe Umschalt „gedrückt“: mittlere Maus schöbe statt zu drehen, und
  // das nächste Drücken von Umschalt im Zug schaltete „fein“ erst bei der Mausbewegung ein.
  private fensterWeg = () => {
    this.zeigerAbbruch();
    this.strg = false;
    this.alt = false;
    this.umschalt = false;
    this.mausBelegen();
  };

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false, stencil: true }); // Stencil: geschlossene Schnittfläche (schnittkappe.ts)
    this.renderer.localClippingEnabled = true; // Schnitt: Clipping-Ebene nur an den Materialien des Modells
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(LEERE);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false; // ein Bild = mehrere render()-Aufrufe (Szene, Umriss, Gizmo, Würfel): bild() setzt zurück
    this.renderer.domElement.className = "ansicht2-canvas";
    container.appendChild(this.renderer.domElement);
    (this.raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;

    // Licht: Umgebung (weiche Reflexe auf gebogenen Flächen) + Sonne für Form
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.szene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.szene.environmentIntensity = 0.55;
    pmrem.dispose();
    const sonne = new THREE.DirectionalLight(0xffffff, 1.6);
    sonne.position.set(150, -200, 300);
    const violett = new THREE.DirectionalLight(STANDARD_FARBEN.licht, STANDARD_FARBEN.lichtStaerke); // Fülllicht: Farbe und Stärke aus den Tokens
    this.fuellLicht = violett;
    violett.position.set(-200, 150, 100);
    // Die Lichter auch auf der Umriss-Ebene: die Maske (umriss.ts) zeichnet dieselbe Szene mit derselben Licht-Anzahl –
    // sonst wechselte der Licht-Stand von three.js zweimal je Bild, und jedes Körpermaterial prüfte sein Programm neu
    sonne.layers.enable(EBENE_UMRISS);
    violett.layers.enable(EBENE_UMRISS);
    this.szene.add(sonne, violett, this.bett, this.objektGruppe, this.vorschau, this.vorschauListeGruppe, this.hilfen, this.kappe.gruppe, this.friedhof);

    // Kamera: Z oben
    this.kamera.up.set(0, 0, 1);
    this.steuerung = new CameraControls(this.kamera, this.renderer.domElement);
    this.steuerung.updateCameraUp();
    this.steuerung.dollyToCursor = true;
    this.steuerung.infinityDolly = false;
    this.steuerung.minDistance = 1;
    this.steuerung.maxDistance = MAX_ABSTAND; // sonst rollt das Rad die Kamera ins Unendliche (Lineal 10^17 cm)
    this.steuerung.smoothTime = 0.12;
    this.steuerung.draggingSmoothTime = 0.04;
    this.mausBelegen();
    void this.steuerung.setLookAt(260, -340, 260, 0, 0, 0, false);

    this.ansichtsWuerfel = new ViewHelper(this.kamera, this.renderer.domElement);
    (this.ansichtsWuerfel as unknown as { center: THREE.Vector3 }).center = new THREE.Vector3();

    this.hoverKante = this.linien([], this.farben.hover, 3.2, true);
    this.auswahlKanten = this.linien([], this.farben.auswahl, 3.2, true);
    this.umriss.farbenSetzen(this.farben.umrissHover, this.farben.umrissAuswahl);
    this.hilfen.add(this.hoverKante, this.auswahlKanten);
    this.fangLinien.renderOrder = 9;
    this.hilfen.add(this.fangLinien);

    this.hilfen.add(this.gizmo.gruppe);
    this.hilfen.add(this.direkt.gruppe);
    this.hilfen.add(this.freiformOverlay.gruppe);
    // Gesperrte Achse beim Ziehen (x/y/z): Linie durch die Basis in der Achsfarbe
    this.achsLinie = this.linien([], this.farben.achseX, 1.6, true);
    this.achsLinie.renderOrder = 7;
    this.hilfen.add(this.achsLinie);
    this.sektorLinie = this.linien([], this.farben.achseZ, 2, true);
    this.sektorLinie.renderOrder = 7;
    this.hilfen.add(this.sektorLinie);

    this.rechteck = document.createElement("div");
    this.rechteck.className = "auswahl-rechteck";
    this.rechteck.hidden = true;
    container.appendChild(this.rechteck);

    this.bett.add(this.raster);
    this.ereignisse();
    this.groessenWaechter = new ResizeObserver(() => this.groesse());
    this.groessenWaechter.observe(container);
    this.groesse();
    this.renderer.setAnimationLoop(() => this.bild());
  }

  // ── Kamera und Maus ────────────────────────────────────────────────────
  // Maus-Navigation nach Belegung (navigation.ts); die linke Taste gehört immer der Auswahl
  private mausBelegen() {
    Object.assign(this.steuerung.mouseButtons, kameraTasten(mausBelegung(mausPreset.peek(), { umschalt: this.umschalt, strg: this.strg, alt: this.alt }), CameraControls.ACTION, this.orthoWert));
    // Schieben 1:1 mit der Maus: camera-controls rechnet in der Perspektive mit der halben Bildhöhe (tan(fov/2)), im
    // Ortho mit der ganzen Frustumbreite – dort ergäbe derselbe Faktor 2 das Doppelte (100 px Maus → 200 px Bild)
    this.steuerung.truckSpeed = this.orthoWert ? 1 : 2;
  }

  // ── Schieben und Zoomen in der Tiefe unter dem Zeiger (Mathe und Begründung: navigation.ts) ─────────
  private navStrahl = new THREE.Raycaster();
  private navKamera = new THREE.PerspectiveCamera();
  // Strahl unter dem Zeiger aus der Kamera am Ende ihrer Fahrt (Endwerte): gezoomt und geschoben wird von dort aus –
  // mitten in einer Fahrt (schnelles Rad) läge der Punkt aus dem gerade gezeichneten Bild daneben
  private strahlAmEnde(e: { clientX: number; clientY: number }) {
    const k = this.navKamera;
    k.copy(this.kameraP);
    k.position.copy(this.steuerung.getPosition(new THREE.Vector3(), true));
    k.up.set(0, 0, 1);
    k.lookAt(this.steuerung.getTarget(new THREE.Vector3(), true));
    k.updateMatrixWorld();
    this.navStrahl.setFromCamera(this.ndc(e), k);
  }
  private letzterWisch = 0; // Zeit des letzten Touchpad-Schiebens: das Ziel wird je Wischgeste einmal gelegt
  // Punkt unter dem Zeiger: sichtbarer Körper oder Region (über dem Schnitt Weggeschnittenes zählt nicht), sonst das
  // Bett z = 0 in Reichweite; null: nichts davon (dann bleibt die Tiefe des Ziels)
  private punktUnterZeiger(e: { clientX: number; clientY: number }): THREE.Vector3 | null {
    const s = this.navStrahl;
    this.strahlAmEnde(e);
    const meshes: THREE.Object3D[] = [];
    for (const [id, d] of this.objekte) {
      if (!this.pickbar(id, d)) continue;
      if (d.art === "koerper") meshes.push(d.mesh);
      else if (d.art !== "ebene" && d.flaeche) meshes.push(d.flaeche);
    }
    // Mit Schnitt wie beim Klicken (schnittTreffer): Weggeschnittenes übergehen, steckt der Strahl dahinter im Körper,
    // ist der Treffer die Schnittfläche
    const z = this.schnittHoehe;
    const hit = z === null ? s.intersectObjects(meshes, false)[0] : this.schnittTreffer(meshes, z, s)[0];
    if (hit) return hit.point;
    const bett = s.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
    return bett && bett.distanceTo(s.ray.origin) < MAX_ABSTAND ? bett : null;
  }
  // Das Ziel (Drehpunkt) auf die Tiefe des Punkts unter dem Zeiger legen; die Kamera bleibt, das Bild ändert sich nicht.
  // Danach schiebt camera-controls diesen Punkt 1:1 mit der Maus (Ebene durch das Ziel). Nur Perspektive: im Ortho
  // hängt das Schieben nicht von der Tiefe ab.
  private zielAnkern(e: { clientX: number; clientY: number }) {
    if (this.orthoWert) return;
    this.fahrtAnhalten();
    const p = this.punktUnterZeiger(e);
    if (!p) return;
    const pos = this.steuerung.getPosition(new THREE.Vector3(), true);
    const ziel = zielAufTiefe({ position: v3(pos), ziel: v3(this.steuerung.getTarget(new THREE.Vector3(), true)) }, v3(p));
    if (ziel) void this.steuerung.setLookAt(pos.x, pos.y, pos.z, ziel[0], ziel[1], ziel[2], false);
  }
  // Rad zoomt (Perspektive) zum Punkt unter dem Zeiger statt zur Ebene durch das Ziel: Kamera und Ziel rücken auf ihn
  // zu, er bleibt im Bild stehen, jeder Schritt rückt um denselben Anteil – nah wie fern. Ohne Punkt: die Ebene
  // durch das Ziel (wie bisher in camera-controls).
  private radZoom(e: WheelEvent) {
    const p = this.zoomPunkt(e);
    if (p) this.zoomUm(p, radFaktor(e), true);
  }
  private zoomPunkt(e: { clientX: number; clientY: number }): THREE.Vector3 | null {
    const pos = this.steuerung.getPosition(new THREE.Vector3(), true);
    const ziel = this.steuerung.getTarget(new THREE.Vector3(), true);
    const blick = ziel.clone().sub(pos).normalize();
    const p = this.punktUnterZeiger(e);
    if (p && p.clone().sub(pos).dot(blick) > 1e-6) return p;
    this.strahlAmEnde(e);
    return this.navStrahl.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(blick, ziel), new THREE.Vector3());
  }
  private zoomUm(p: THREE.Vector3, faktor: number, uebergang: boolean) {
    const pos = this.steuerung.getPosition(new THREE.Vector3(), true);
    const ziel = this.steuerung.getTarget(new THREE.Vector3(), true);
    const k = zoomZumPunkt({ position: v3(pos), ziel: v3(ziel) }, v3(p), faktor, { min: this.steuerung.minDistance, max: MAX_ABSTAND });
    void this.steuerung.setLookAt(...k.position, ...k.ziel, uebergang);
  }
  // Kamera-Zug mit gehaltener Taste (Ereignisse unten). Zoomen per Ziehen (Strg+Mitte, Alt+Rechts) in der Perspektive:
  // auf den Punkt zu, der beim Wechsel zum Zoomen unter dem Zeiger lag; Richtung wie bisher (nach oben: weiter weg,
  // 8 px = ein Schritt × 0,95)
  private kameraZug: { zeiger: number; knopf: number; x: number; y: number; art: KameraAktion; p: THREE.Vector3 | null } | null = null;
  // Aktion des Zugs mit den Zusatztasten des Ereignisses abgleichen; beim Wechsel den Anker an der letzten Zeigerstelle
  // setzen (Schieben: Ziel auf die Tiefe, Zoomen: der Punkt)
  private kameraZugArt(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) {
    const z = this.kameraZug;
    if (!z) return;
    const b = mausBelegung(mausPreset.peek(), { umschalt: e.shiftKey, strg: e.ctrlKey || e.metaKey, alt: e.altKey });
    const art = z.knopf === 1 ? b.mitte : b.rechts;
    if (art === z.art) return;
    z.art = art;
    z.p = null;
    if (this.orthoWert) return; // Ortho: camera-controls schiebt und zoomt selbst (Schieben hängt nicht von der Tiefe ab)
    const stelle = { clientX: z.x, clientY: z.y };
    if (art === "schieben") this.zielAnkern(stelle);
    else if (art === "zoomen") {
      this.fahrtAnhalten();
      z.p = this.zoomPunkt(stelle);
    }
  }
  // Laufende Kamerafahrt (Radzoom, Übergang) dort anhalten, wo sie gerade ist: Endwerte = das gezeichnete Bild.
  // Ein Zug, der mitten in einer Fahrt beginnt, rechnet dann vom sichtbaren Bild aus, statt ans Ende zu springen.
  private fahrtAnhalten() {
    const pos = this.steuerung.getPosition(new THREE.Vector3(), false);
    const ziel = this.steuerung.getTarget(new THREE.Vector3(), false);
    if (pos.distanceToSquared(this.steuerung.getPosition(new THREE.Vector3(), true)) < 1e-18 && ziel.distanceToSquared(this.steuerung.getTarget(new THREE.Vector3(), true)) < 1e-18) return;
    void this.steuerung.setLookAt(pos.x, pos.y, pos.z, ziel.x, ziel.y, ziel.z, false);
  }
  // Maus-Belegung gewechselt (Einstellungen): wirkt sofort
  mausNeu() {
    if (!this.beendet) this.mausBelegen();
  }

  // Alles einpassen, die Blickrichtung bleibt (wie ansicht.kamera {einpassen}). Nicht über camera-controls fitToBox:
  // das rastet die Drehung auf 90°-Schritte ein – nach dem ersten Körper, Pos1 oder dem Laden stünde die Kamera
  // waagrecht vor dem Bett (Bett von der Kante), und ein gegriffener Körper zöge dort in X/Z statt auf dem Bett
  // (flacher Blick → senkrechte Zugebene).
  alles(uebergang = true) {
    const richtung = this.steuerung.getPosition(new THREE.Vector3(), true).sub(this.steuerung.getTarget(new THREE.Vector3(), true));
    if (richtung.lengthSq() < 1e-12) richtung.set(...RICHTUNG.iso);
    const { position: p, ziel: m } = this.blick(richtung, this.kameraP.aspect, this.kameraP.fov, true);
    void this.blickSetzen(p, m, uebergang);
  }

  ansicht(v: Voreinstellung) {
    const { position: p, ziel: m } = this.blick(new THREE.Vector3(...RICHTUNG[v]), this.kameraP.aspect, this.kameraP.fov);
    void this.blickSetzen(p, m, true);
  }

  // ── Ortho ─────────────────────────────────────────────────────
  // Gerechnet wird immer wie mit der Perspektive (Position, Ziel, Abstand). Im Ortho steht die Kamera ORTHO_ABSTAND
  // zurück, der Abstand wird zum Maßstab: Frustumhöhe = 2·d·tan(fov/2), gezoomt über camera.zoom.
  get ortho(): boolean {
    return this.orthoWert;
  }
  private orthoBasis = 200; // Frustumhöhe bei zoom 1 (mm), gesetzt beim Umschalten
  // Sichtbare Höhe am Ziel in mm (Ortho: Frustum/zoom, Perspektive: im Zielabstand)
  private sichtHoehe(): number {
    if (this.orthoWert) return (this.kameraO.top - this.kameraO.bottom) / Math.max(this.kameraO.zoom, 1e-9);
    const d = this.steuerung.getPosition(new THREE.Vector3(), true).distanceTo(this.steuerung.getTarget(new THREE.Vector3(), true));
    return orthoHoehe(d, this.kameraP.fov);
  }
  private orthoFrustum() {
    const h = this.orthoBasis / 2, a = this.kameraP.aspect || 1;
    Object.assign(this.kameraO, { left: -h * a, right: h * a, top: h, bottom: -h });
    this.kameraO.updateProjectionMatrix();
  }
  // Umschalten: Ziel, Blickrichtung und der Maßstab am Ziel bleiben
  orthoSetzen(an: boolean) {
    if (an === this.orthoWert || this.beendet) return;
    const pos = this.steuerung.getPosition(new THREE.Vector3(), true);
    const ziel = this.steuerung.getTarget(new THREE.Vector3(), true);
    const r = pos.clone().sub(ziel);
    const d = r.length() || 1;
    r.divideScalar(d);
    if (an) {
      this.orthoBasis = orthoHoehe(d, this.kameraP.fov);
      this.steuerung.minZoom = this.orthoBasis / orthoHoehe(MAX_ABSTAND, this.kameraP.fov);
      this.orthoFrustum();
      this.kameraO.zoom = 1;
      this.kameraO.up.set(0, 0, 1);
      this.kameraO.position.copy(ziel).addScaledVector(r, ORTHO_ABSTAND);
      this.kameraO.lookAt(ziel);
      void this.steuerung.zoomTo(1, false);
      this.orthoWert = true;
      this.steuerung.camera = this.kameraO;
      const q = ziel.clone().addScaledVector(r, ORTHO_ABSTAND);
      void this.steuerung.setLookAt(q.x, q.y, q.z, ziel.x, ziel.y, ziel.z, false);
    } else {
      const dNeu = perspektivAbstand(this.sichtHoehe(), this.kameraP.fov);
      void this.steuerung.zoomTo(1, false);
      this.orthoWert = false;
      this.kameraP.zoom = 1;
      this.kameraP.updateProjectionMatrix();
      this.steuerung.camera = this.kameraP;
      const q = ziel.clone().addScaledVector(r, dNeu);
      void this.steuerung.setLookAt(q.x, q.y, q.z, ziel.x, ziel.y, ziel.z, false);
    }
    this.steuerung.update(0);
    this.ansichtsWuerfel.dispose();
    this.ansichtsWuerfel = new ViewHelper(this.kamera, this.renderer.domElement);
    (this.ansichtsWuerfel as unknown as { center: THREE.Vector3 }).center = new THREE.Vector3();
    this.mausBelegen();
    this.hoverNeu();
  }
  // Kamera auf Position/Ziel (perspektivisch gedacht) setzen; im Ortho wird der Abstand zum Maßstab
  private blickSetzen(p: THREE.Vector3, m: THREE.Vector3, uebergang: boolean): Promise<void> {
    if (!this.orthoWert) return this.steuerung.setLookAt(p.x, p.y, p.z, m.x, m.y, m.z, uebergang);
    const r = p.clone().sub(m);
    const d = r.length() || 1;
    r.divideScalar(d);
    const q = m.clone().addScaledVector(r, ORTHO_ABSTAND);
    const zoom = this.steuerung.zoomTo(this.orthoBasis / orthoHoehe(d, this.kameraP.fov), uebergang);
    return Promise.all([zoom, this.steuerung.setLookAt(q.x, q.y, q.z, m.x, m.y, m.z, uebergang)]).then(() => {});
  }
  // Tiefe eines Punkts wie die Strahl-Abstände des Raycasters (Perspektive: ab der Kamera, Ortho: ab der Nahebene)
  private tiefeVon(p: THREE.Vector3): number {
    if (!this.orthoWert) return p.distanceTo(this.kamera.position);
    const dir = this.kameraO.getWorldDirection(new THREE.Vector3());
    return p.clone().sub(this.kameraO.position).dot(dir) - this.kameraO.near;
  }

  // Hülle der gezeichneten Objekte (alle oder diese Ids); leer, wenn nichts davon gezeichnet ist. Seit 0.8.6
  // ohne Bett: „Alles zeigen“ richtet sich nur nach den Objekten.
  private huelle(ids?: readonly string[]): THREE.Box3 {
    const box = new THREE.Box3();
    for (const id of ids ?? this.objekte.keys()) {
      const d = this.objekte.get(id);
      if (!d?.gruppe.visible || (!ids && d.art === "ebene")) continue; // Ebenen rahmen „Alles zeigen“ nicht mit ein
      box.union(new THREE.Box3().setFromObject(d.gruppe));
    }
    return box;
  }

  // Kamera für eine Blickrichtung: wie die Ansichtsknöpfe (großzügiger Abstand um die Mitte) oder eingepasst
  // (Hüllkugel mit Rand: Alles zeigen 1,4 wie Blender, F auf die Auswahl enger 1,1 – sie soll das Bild füllen)
  private blick(richtung: THREE.Vector3, aspect: number, fov: number, einpassen?: Einpassen): { position: THREE.Vector3; ziel: THREE.Vector3 } {
    const n = richtung.clone().normalize();
    if (einpassen) {
      let box = this.huelle(einpassen === true ? undefined : einpassen);
      if (box.isEmpty()) box = new THREE.Box3(new THREE.Vector3(-LEERE_SZENE, -LEERE_SZENE, 0), new THREE.Vector3(LEERE_SZENE, LEERE_SZENE, 0));
      const kugel = box.getBoundingSphere(new THREE.Sphere());
      const senkrecht = THREE.MathUtils.degToRad(fov);
      const waagrecht = 2 * Math.atan(Math.tan(senkrecht / 2) * aspect);
      const d = (Math.max(kugel.radius, 1) / Math.sin(Math.min(senkrecht, waagrecht) / 2)) * (einpassen === true ? RAND_ALLES : RAND_AUSWAHL);
      return { ziel: kugel.center.clone(), position: kugel.center.clone().addScaledVector(n, d) };
    }
    const box = this.huelle();
    const m = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const d = Math.max(200, box.isEmpty() ? 300 : box.getSize(new THREE.Vector3()).length() * 2);
    return { ziel: m, position: m.clone().addScaledVector(n, d) };
  }

  private kameraStand(position: THREE.Vector3, ziel: THREE.Vector3, fov: number): KameraStand {
    const hilf = new THREE.Object3D();
    hilf.up.set(0, 0, 1);
    hilf.position.copy(position);
    hilf.lookAt(ziel);
    const blick = position.clone().sub(ziel).normalize();
    const ansicht = VOREINSTELLUNGEN.find((v) => new THREE.Vector3(...RICHTUNG[v]).normalize().dot(blick) > 1 - 1e-9);
    return { position: v3(position), ziel: v3(ziel), oben: v3(new THREE.Vector3(0, 1, 0).applyQuaternion(hilf.quaternion)), fov, ...(ansicht && { ansicht }) };
  }

  // Wohin die Kamera fährt (Endwerte, auch mitten in einer Kamerafahrt)
  // Im Ortho die gleichwertige perspektivische Position (Abstand aus dem Maßstab) – kameraSetzen nimmt sie zurück
  kameraLesen(): KameraStand {
    const ziel = this.steuerung.getTarget(new THREE.Vector3(), true);
    let position = this.steuerung.getPosition(new THREE.Vector3(), true);
    if (this.orthoWert) {
      const r = position.clone().sub(ziel).normalize();
      position = ziel.clone().addScaledVector(r, perspektivAbstand(this.sichtHoehe(), this.kameraP.fov));
    }
    return this.kameraStand(position, ziel, this.kameraP.fov);
  }

  // Kamera setzen: Voreinstellung, oder Position/Ziel (fehlt eins, bleibt das andere bzw. der Blickabstand), dazu
  // einpassen. Mit Übergang wartet sie höchstens 2 s auf das Ende der Fahrt (verborgen zeichnet niemand weiter).
  async kameraSetzen(z: { ansicht?: Voreinstellung; position?: Vec3; ziel?: Vec3; einpassen?: Einpassen }, uebergang = false): Promise<KameraStand> {
    const stand = this.kameraLesen();
    const alt = { position: new THREE.Vector3(...stand.position), ziel: new THREE.Vector3(...stand.ziel) };
    let ziel = z.ziel ? new THREE.Vector3(...z.ziel) : alt.ziel.clone();
    let position = z.position ? new THREE.Vector3(...z.position) : ziel.clone().add(alt.position.clone().sub(alt.ziel));
    if (position.distanceTo(ziel) < 1e-6) position = ziel.clone().add(alt.position.clone().sub(alt.ziel));
    if (z.ansicht) ({ position, ziel } = this.blick(new THREE.Vector3(...RICHTUNG[z.ansicht]), this.kameraP.aspect, this.kameraP.fov, z.einpassen));
    else if (z.einpassen) ({ position, ziel } = this.blick(position.clone().sub(ziel), this.kameraP.aspect, this.kameraP.fov, z.einpassen));
    const fahrt = this.blickSetzen(position, ziel, uebergang);
    if (uebergang) await Promise.race([fahrt, new Promise((r) => setTimeout(r, 2000))]);
    return this.kameraLesen();
  }

  // Bild der Szene in breite × hoehe als PNG. Gezeichnet und gelesen wird im selben Task: preserveDrawingBuffer
  // ist aus, nach dem Anzeigen wäre der Puffer leer (und in einem verborgenen Fenster läuft der Takt nicht).
  // In ein RenderTarget ginge es auch, dort fehlten aber Tonemapping und sRGB – das Bild sähe anders aus als die
  // Ansicht. Danach wird sofort wieder die normale Ansicht gezeichnet, damit das Fenster nicht flackert.
  async bildAufnehmen(o: BildOptionen): Promise<{ png: Uint8Array; breite: number; hoehe: number; kamera: KameraStand }> {
    const b = Math.max(1, Math.round(o.breite));
    const h = Math.max(1, Math.round(o.hoehe));
    const raster = o.ansicht === "raster";
    const hb = Math.floor(b / 2);
    const hh = Math.floor(h / 2);
    const kacheln = raster
      ? RASTER.map(([v, name], i) => ({ v, name, x: i % 2 ? hb : 0, y: i < 2 ? 0 : hh, w: i % 2 ? b - hb : hb, h: i < 2 ? hh : h - hh }))
      : [{ v: (o.ansicht ?? "aktuell") as "aktuell" | Voreinstellung, name: "", x: 0, y: 0, w: b, h }];
    const rgba = new Uint8ClampedArray(b * h * 4);
    const r = this.renderer;
    const gl = r.getContext();
    const alt = { verhaeltnis: r.getPixelRatio(), groesse: r.getSize(new THREE.Vector2()), hover: this.hover, fang: this.fangLinien.visible, bett: this.bett.visible, gizmo: this.gizmo.gruppe.visible };
    let kamera: KameraStand | null = null;
    this.schnittPausiert = true; // Bilder (Vorschaubild, Fern-Bild) zeigen nie einen Schnitt
    this.schnittAktualisieren();
    try {
      // Bild ohne Hover, Fang-Hilfslinien, Gizmo und Umriss (der läuft nur in bild()); die Auswahl bleibt getönt.
      // Ohne Größen-Culling: das Bild hat seine eigene Kamera (das nächste bild() rechnet es neu)
      this.kleineAusblenden(false);
      this.hoverSetzen({});
      this.fangLinien.visible = false;
      this.gizmo.gruppe.visible = false;
      this.bett.visible = o.bett !== false;
      r.setPixelRatio(1);
      for (const t of kacheln) {
        if (t.w < 1 || t.h < 1) continue;
        r.setSize(t.w, t.h, false);
        for (const m of this.linienMaterialien) m.resolution.set(t.w, t.h);
        const k = this.bildKamera(t.v, t.w / t.h, o.einpassen);
        // Raster für diese Kamera (Mitte und Reichweite); das nächste Bild setzt es wieder für die Ansicht
        rasterNachfuehren(this.raster, { ziel: k.ziel, abstand: k.abstand, vonUnten: k.kamera.position.z < 0, rasterAn: this.rasterLinien });
        r.setRenderTarget(null);
        r.clear();
        r.render(this.szene, k.kamera);
        if (o.wuerfel) {
          const w = new ViewHelper(k.kamera, r.domElement);
          w.location = { left: Math.max(0, t.w - 128), top: null, right: 0, bottom: 0 };
          w.render(r);
          w.dispose();
        }
        const zeilen = new Uint8Array(t.w * t.h * 4);
        gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, zeilen);
        for (let y = 0; y < t.h; y++) rgba.set(zeilen.subarray((t.h - 1 - y) * t.w * 4, (t.h - y) * t.w * 4), ((t.y + y) * b + t.x) * 4); // GL zählt von unten
        if (!raster) kamera = k.stand;
      }
    } finally {
      r.setPixelRatio(alt.verhaeltnis);
      r.setSize(alt.groesse.x, alt.groesse.y, false);
      for (const m of this.linienMaterialien) m.resolution.set(this.container.clientWidth || 1, this.container.clientHeight || 1);
      this.bett.visible = alt.bett;
      this.fangLinien.visible = alt.fang;
      this.gizmo.gruppe.visible = alt.gizmo;
      this.hoverSetzen(alt.hover);
      this.schnittPausiert = false;
      this.schnittAktualisieren();
      if (!this.beendet) {
        this.kleineAusblenden();
        r.clear();
        r.render(this.szene, this.kamera);
        if (this.wuerfelAn) this.ansichtsWuerfel.render(r);
      }
    }
    const png = await pngKodieren(rgba, b, h, raster ? kacheln : []);
    return { png, breite: b, hoehe: h, kamera: kamera ?? this.kameraLesen() };
  }

  // Zugang für Prüfbilder (pruefbild.ts) – Kacheln, Ortho, Hervorheben, Schnitt, Gelenk nur fürs Bild; was
  // pruefbild.ts dabei ändert, nimmt es im selben Task zurück
  pruefbildZugang(): PruefbildZugang {
    return {
      renderer: this.renderer,
      szene: this.szene,
      objekte: this.objekte,
      bett: this.bett,
      gizmo: this.gizmo.gruppe,
      fangLinien: this.fangLinien,
      kamera: this.kameraP,
      linienMaterialien: this.linienMaterialien,
      container: this.container,
      beendet: () => this.beendet,
      hervorhebung: () => this.hervorhebung,
      hervorhebungSetzen: (h) => this.hervorhebungSetzen(h),
      hoverLeeren: () => {
        const h = this.hover;
        this.hoverSetzen({});
        return () => this.hoverSetzen(h);
      },
      blick: (r, aspect, fov, einpassen) => {
        const b = this.blick(new THREE.Vector3(...r), aspect, fov, einpassen);
        return { position: v3(b.position), ziel: v3(b.ziel) };
      },
      kameraStand: (p, z, fov) => this.kameraStand(new THREE.Vector3(...p), new THREE.Vector3(...z), fov),
      kameraJetzt: () => ({ position: v3(this.steuerung.getPosition(new THREE.Vector3(), true)), ziel: v3(this.steuerung.getTarget(new THREE.Vector3(), true)) }),
      richtung: (v) => [...RICHTUNG[v]],
      alleZeigen: () => this.kleineAusblenden(false),
      zeichnen: () => {
        this.kleineAusblenden();
        this.renderer.clear();
        this.renderer.render(this.szene, this.kamera);
        this.ansichtsWuerfel.render(this.renderer);
      },
    };
  }

  // Kamera für ein Bild in der aktuellen Projektion (im Ortho orthografisch mit demselben Maßstab)
  private bildKamera(v: "aktuell" | Voreinstellung, aspect: number, einpassen?: Einpassen): { kamera: THREE.PerspectiveCamera | THREE.OrthographicCamera; stand: KameraStand; ziel: THREE.Vector3; abstand: number } {
    const fov = this.kameraP.fov;
    let position: THREE.Vector3, ziel: THREE.Vector3;
    if (v === "aktuell") {
      const st = this.kameraLesen();
      position = new THREE.Vector3(...st.position);
      ziel = new THREE.Vector3(...st.ziel);
      if (einpassen) ({ position, ziel } = this.blick(position.clone().sub(ziel), aspect, fov, einpassen));
    } else ({ position, ziel } = this.blick(new THREE.Vector3(...RICHTUNG[v]), aspect, fov, einpassen));
    const abstand = position.distanceTo(ziel);
    let kam: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    if (this.orthoWert) {
      const hh = orthoHoehe(abstand, fov) / 2;
      kam = new THREE.OrthographicCamera(-hh * aspect, hh * aspect, hh, -hh, this.kameraO.near, this.kameraO.far);
      kam.position.copy(ziel).addScaledVector(position.clone().sub(ziel).normalize(), ORTHO_ABSTAND);
    } else {
      const t = sichtTiefe(abstand);
      kam = new THREE.PerspectiveCamera(fov, aspect, t.nah, t.fern);
      kam.position.copy(position);
    }
    kam.up.set(0, 0, 1);
    kam.lookAt(ziel);
    kam.updateProjectionMatrix();
    kam.updateMatrixWorld();
    return { kamera: kam, stand: this.kameraStand(position, ziel, fov), ziel, abstand };
  }

  // Welt → Fensterkoordinaten (Maß-HUD, E2E, Fang); tiefe = Abstand zur Kamera (Fang: der kameranähere gewinnt)
  private projV = new THREE.Vector3();
  projizieren(p: Vec3): { x: number; y: number; tiefe: number } | null {
    const v = this.projV.set(p[0], p[1], p[2]).project(this.kamera);
    if (v.z > 1 || v.z < -1) return null;
    const r = this.bildRahmen ?? (this.bildRahmen = this.renderer.domElement.getBoundingClientRect());
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height, tiefe: this.tiefeVon(this.projV.set(p[0], p[1], p[2])) };
  }

  // Verdeckung: trifft der Strahl von der Kamera zu p vorher eine Körperfläche? Toleranz max(1e-5 · Tiefe,
  // 0,01 mm); die gerade getroffene Fläche verdeckt nie (Punkte auf ihr und ihren Kanten), `ohne` (gezogene Objekte)
  // auch nicht. Druckhilfen sind durchscheinend – sie verdecken nichts.
  private verdeckStrahl = new THREE.Raycaster();
  verdeckt(p: Vec3, o: { ohne: ReadonlySet<string>; flaeche?: { objekt: string; tag: Tag } }): boolean {
    const schnittZ = this.schnittHoehe;
    if (oberhalb(schnittZ, p[2])) return true; // über dem Schnitt gibt es nichts zu fangen
    const ziel = new THREE.Vector3(...p);
    // Ortho: paralleler Strahl aus der Nahebene (Fang-Verdeckung)
    const von = this.orthoWert
      ? ziel.clone().addScaledVector(this.kameraO.getWorldDirection(new THREE.Vector3()), -this.tiefeVon(ziel))
      : this.kamera.position.clone();
    const r = ziel.clone().sub(von);
    const tiefe = r.length();
    if (!(tiefe > 1e-9)) return false;
    const s = this.verdeckStrahl;
    (s as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
    s.set(von, r.divideScalar(tiefe));
    s.far = tiefe;
    const meshes: THREE.Object3D[] = [];
    for (const [id, d] of this.objekte) if (d.art === "koerper" && d.gruppe.visible && !o.ohne.has(id)) meshes.push(d.mesh);
    let h: THREE.Intersection | undefined;
    if (schnittZ === null) h = s.intersectObjects(meshes, false)[0];
    else {
      // mit Schnitt verdeckt nur, was unter dem Schnitt liegt (die erste Fläche kann weggeschnitten sein)
      (s as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = false;
      h = ersterUnterhalb(s.intersectObjects(meshes, false).map((x) => ({ p: v3(x.point), x })), schnittZ)?.x;
      (s as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
    }
    if (!h || h.distance >= tiefe - Math.max(1e-5 * tiefe, 0.01)) return false;
    // Punkte AUF der gerade getroffenen Fläche (ihre Ecken, Kantenmitten) verdeckt sie nicht – streifende Strahlen am Rand
    // träfen sie sonst knapp davor. Punkte dahinter schon (die verdeckte Ecke unter der gegriffenen Oberseite).
    if (o.flaeche && h.object.userData.objekt === o.flaeche.objekt && h.face) {
      const d = this.objekte.get(o.flaeche.objekt) as KoerperDarstellung | undefined;
      const idx = (h.faceIndex ?? 0) * 3;
      if (d?.netz.flaechen.find((f) => idx >= f.start && idx < f.start + f.anzahl)?.tag === o.flaeche.tag) {
        const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
        if (Math.abs(n.dot(ziel.clone().sub(h.point))) <= Math.max(1e-3, 1e-5 * tiefe)) return false;
      }
    }
    return true;
  }

  // Gestrichelte Fang-Hilfslinien vom Merkpunkt bis zum Fangpunkt, in Achsfarbe (u/v: Hilfsfarbe)
  fangLinienSetzen(linien: readonly { a: Vec3; b: Vec3; achse: "x" | "y" | "z" | "u" | "v" }[]) {
    for (const c of [...this.fangLinien.children]) {
      this.fangLinien.remove(c);
      this.entsorgen(c);
    }
    const farbe = { x: this.farben.achseX, y: this.farben.achseY, z: this.farben.achseZ, u: this.farben.fang, v: this.farben.fang };
    for (const l of linien) {
      if (Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1], l.b[2] - l.a[2]) < 1e-9) continue;
      const g = new LineGeometry();
      g.setPositions([...l.a, ...l.b]);
      const strich = Math.max(0.3, Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1], l.b[2] - l.a[2]) / 30); // Strichlänge in mm
      const m = new LineMaterial({ color: farbe[l.achse], linewidth: 1.4, depthTest: false, transparent: true, dashed: true, dashSize: strich, gapSize: strich * 0.7, worldUnits: false });
      m.resolution.set(this.container.clientWidth || 1, this.container.clientHeight || 1);
      this.linienMaterialien.push(m);
      const linie = new Line2(g, m);
      linie.computeLineDistances();
      linie.renderOrder = 9;
      this.fangLinien.add(linie);
    }
  }

  // ── Farben (Tokens) ────────────────────────────────────────────────────
  // Färbt Gizmo, Rasterachsen, Kanten, Töne und Umriss neu. Gleiche Farben ändern nichts (kein Puffer-Upload).
  farbenSetzen(f: AnsichtFarben) {
    if (gleicheFarben(f, this.farben)) return;
    this.farben = { ...f };
    this.farbStand++;
    this.gizmo.farbenSetzen(f);
    this.direkt.farbenSetzen(f);
    rasterFarbenSetzen(this.raster, { fein: f.rasterFein, grob: f.rasterGrob, achseX: f.achseX, achseY: f.achseY });
    this.fuellLicht.color.setHex(f.licht);
    this.fuellLicht.intensity = f.lichtStaerke;
    this.kappe.farbeSetzen(f.schnitt);
    (this.hoverKante.material as LineMaterial).color.setHex(f.hover);
    (this.auswahlKanten.material as LineMaterial).color.setHex(f.auswahl);
    this.umriss.farbenSetzen(f.umrissHover, f.umrissAuswahl);
    for (const id of this.objekte.keys()) this.einfaerben(id);
    for (const e of this.vorschauEintraege) this.vorschauFaerben(e);
    for (const [id, d] of [...this.skizzenDaten]) this.skizzeSetzen(id, d); // Skizzen färben je Element
  }

  // Tokens neu aus dem CSS lesen (Variablen am :root oder am Container der Ansicht)
  farbenNeuLesen() {
    if (this.beendet) return;
    this.farbenSetzen(farbenAusCss(this.container));
    // 3D-Hintergrund aus Thema/Einstellungen (--ansicht-hintergrund, themen.css)
    const h = getComputedStyle(this.container).getPropertyValue("--ansicht-hintergrund").trim();
    if (h) this.renderer.setClearColor(h);
  }

  farbenLesen(): Readonly<AnsichtFarben> {
    return this.farben;
  }

  // ── Objekte ────────────────────────────────────────────────────────────
  private linien(seg: number[] | Float32Array, farbe: number, breite: number, oben = false): LineSegments2 {
    const g = new LineSegmentsGeometry();
    if (seg.length) g.setPositions(seg);
    const m = new LineMaterial({ color: farbe, linewidth: breite, worldUnits: false, depthTest: !oben, transparent: oben });
    m.resolution.set(this.container.clientWidth || 1, this.container.clientHeight || 1);
    this.linienMaterialien.push(m);
    const l = new LineSegments2(g, m);
    l.renderOrder = oben ? 5 : 1;
    if (!seg.length) l.visible = false;
    return l;
  }

  // Neue Geometrie für ein Objekt: es steht im Szenenstand; eine Anzeige-Lage galt der alten Geometrie (die Bindung
  // setzt sie gleich danach neu, falls sie noch gilt – anzeigeLagenSetzen)
  // Netzkörper (`netzkoerper`): ein Mesh wie ein Körper (Hover, Auswahl, Umriss, Gizmo gleich), aber ohne
  // Flächen und ohne Kanten-Tags – die Kantenlinien kommen als fertige Strecken (netzanzeige.ts, scharfe Kanten).
  koerperSetzen(id: string, netz: Netz, platzierung: Matrix4, o: { netzkoerper?: boolean; kantenSegmente?: Float32Array; huelle?: "quader" | "konvex" } = {}) {
    // Erst das gemeinsame Netz holen, dann die alte Darstellung entfernen: zeichnet der Körper dasselbe Netz neu (Farbe,
    // Sichtbarkeit, Darstellung), bleiben BVH und GPU-Puffer stehen, statt freigegeben und neu gebaut zu werden
    const geteilt = this.geteiltesNetz(netz, o.kantenSegmente);
    this.entfernenIntern(id);
    this.szeneLagen.set(id, platzierung);
    const g = new THREE.BufferGeometry();
    for (const n of ["position", "normal"] as const) g.setAttribute(n, geteilt.traeger.getAttribute(n));
    g.setIndex(geteilt.traeger.getIndex());
    g.boundingSphere = geteilt.traeger.boundingSphere;
    g.boundingBox = geteilt.traeger.boundingBox;
    const farben = new Float32Array(netz.positionen.length);
    g.setAttribute("color", new THREE.BufferAttribute(farben, 3));
    // indirect (am Träger): ohne sortiert der BVH das geteilte netz.indizes um – faceIndex passte dann nicht mehr zu den
    // Bereichen in netz.flaechen und ein Flächenklick träfe den Tag einer anderen Fläche
    g.boundsTree = geteilt.traeger.boundsTree;
    g.userData.geteilt = true;
    // Material je Körper: Hover/Auswahl tönen über dessen Farbe und emissive (farben.ts), ohne Puffer-Upload
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.userData = { objekt: id, art: "koerper" };
    const kantenPolylinien = new Map(netz.kanten.map((k) => [k.tag, k.punkte] as const));
    const kanten = this.linien([], this.farben.kante, KANTEN_BREITE.grund);
    kanten.geometry.dispose();
    kanten.geometry = geteilt.kanten;
    const kantenDa = (geteilt.kanten.getAttribute("instanceStart")?.count ?? 0) > 0;
    kanten.visible = kantenDa;
    const gruppe = new THREE.Group();
    gruppe.matrixAutoUpdate = false;
    gruppe.matrix.fromArray(platzierung);
    gruppe.add(mesh, kanten);
    this.objektGruppe.add(gruppe);
    const faerbung = new KoerperFaerbung({ material: mat, farben: g.getAttribute("color") as THREE.BufferAttribute, kanten: kanten.material as LineMaterial, bereiche: geteilt.flaechenEcken });
    faerbung.hochgeladen = () => void this.farbUploads++;
    this.objekte.set(id, { art: "koerper", gruppe, mesh, kanten, netz, flaechenEcken: geteilt.flaechenEcken, kantenPolylinien, faerbung, geteilt, kantenDa, ...((o.netzkoerper || o.huelle) && { netzkoerper: true as const }), ...(o.huelle && { huelle: o.huelle }) });
    this.einfaerben(id);
    this.sichtbarkeit(id);
  }

  // Gemeinsame Puffer je Netz (1.1): beim ersten Körper gebaut, mit dem letzten entsorgt. Die Liste je Netz hält nur
  // lebende Einträge (verschiedene Kantenstrecken zum selben Netz)
  private geteilteNetze = new WeakMap<Netz, GeteiltesNetz[]>();
  private geteiltesNetz(netz: Netz, kantenSegmente: Float32Array | undefined): GeteiltesNetz {
    let liste = this.geteilteNetze.get(netz);
    const da = liste?.find((x) => x.kantenQuelle === kantenSegmente);
    if (da) {
      da.nutzer++;
      return da;
    }
    const traeger = new THREE.BufferGeometry();
    const punkte = new THREE.BufferAttribute(netz.positionen, 3);
    traeger.setAttribute("position", punkte);
    traeger.setAttribute("normal", new THREE.BufferAttribute(netz.normalen, 3));
    traeger.setIndex(new THREE.BufferAttribute(netz.indizes, 1));
    traeger.computeBoundingSphere();
    traeger.computeBoundingBox();
    traeger.computeBoundsTree({ indirect: true });
    const flaechenEcken = new Map<Tag, [number, number]>();
    for (const f of netz.flaechen) {
      let von = Infinity, bis = -Infinity;
      for (let i = f.start; i < f.start + f.anzahl; i++) {
        von = Math.min(von, netz.indizes[i]);
        bis = Math.max(bis, netz.indizes[i] + 1);
      }
      if (von < bis) flaechenEcken.set(f.tag, [von, bis]);
    }
    const kanten = new LineSegmentsGeometry();
    const seg = kantenSegmente ?? segmente(netz.kanten.map((k) => k.punkte));
    if (seg.length) kanten.setPositions(seg);
    kanten.userData.geteilt = true;
    const neu: GeteiltesNetz = { netz, traeger, flaechenEcken, kanten, kantenQuelle: kantenSegmente, nutzer: 1, hochgeladen: false };
    punkte.onUpload(() => void (neu.hochgeladen = true)); // Normalen kommen im selben Zug (gleiche Geometrie)
    if (!liste) this.geteilteNetze.set(netz, (liste = []));
    liste.push(neu);
    this.geteilteZahl++;
    return neu;
  }
  private geteilteZahl = 0; // lebende gemeinsame Netze (Diagnose)
  // Der letzte Nutzer ist weg. three.js gibt GPU-Puffer nur über eine Geometrie frei, die es gezeichnet hat (der Träger
  // wird nie gezeichnet, und die Körper-Geometrien lösen Punkte, Normalen und Index vor ihrem dispose() ab, weil andere
  // Körper noch damit zeichnen). Darum gehen die gemeinsamen Puffer an den Friedhof: Geometrien nur mit ihnen, die das
  // nächste Bild erfasst, ohne sie zu zeichnen – danach entsorgt (friedhofLeeren).
  private geteiltesFreigeben(x: GeteiltesNetz) {
    if (--x.nutzer > 0) return;
    this.geteilteZahl--;
    const liste = this.geteilteNetze.get(x.netz);
    const i = liste?.indexOf(x) ?? -1;
    if (i >= 0) liste!.splice(i, 1);
    if (liste && !liste.length) this.geteilteNetze.delete(x.netz);
    x.kanten.dispose(); // die Kantenlinien zeichnen alle Körper mit genau dieser Geometrie – three.js kennt sie
    const t = x.traeger;
    // Nie hochgeladen (kein Körper je gezeichnet): auf der GPU liegt nichts – ein Index kommt nur beim Zeichnen hinauf
    if (x.hochgeladen) {
      this.friedhofDazu({ position: t.getAttribute("position"), normal: t.getAttribute("normal") }, t.getIndex(), t.boundingSphere);
      if (x.grobIndex) this.friedhofDazu({}, x.grobIndex, t.boundingSphere);
    }
    t.disposeBoundsTree();
    t.dispose();
  }
  private friedhof = new THREE.Group();
  private friedhofMaterial = new THREE.MeshBasicMaterial({ visible: false }); // nie gezeichnet: kein Programm, kein Aufruf
  private friedhofDazu(attribute: Record<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute>, index: THREE.BufferAttribute | null, kugel: THREE.Sphere | null) {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(attribute)) g.setAttribute(name, a);
    g.setIndex(index);
    g.boundingSphere = kugel; // sonst rechnet das Sortieren eine
    const m = new THREE.Mesh(g, this.friedhofMaterial);
    m.frustumCulled = false; // immer erfasst
    m.matrixAutoUpdate = false;
    m.raycast = () => {};
    this.friedhof.add(m);
  }
  // Nach einem render() der Szene: three.js hat jede Friedhof-Geometrie erfasst (projectObject), dispose() gibt ihre
  // Puffer jetzt wirklich frei
  private friedhofLeeren() {
    if (!this.friedhof.children.length) return;
    for (const m of this.friedhof.children) (m as THREE.Mesh).geometry.dispose();
    this.friedhof.clear();
  }

  koerperFarbeSetzen(id: string, farbe?: string) {
    const d = this.objekte.get(id);
    if (d?.art !== "koerper") return;
    d.faerbung.grundfarbeSetzen(farbe && /^#[0-9a-f]{6}$/i.test(farbe) ? Number.parseInt(farbe.slice(1), 16) : null);
    this.einfaerben(id);
  }

  // Trimmen: die Teilstücke unter dem Zeiger bzw. unter dem Strich (je eine Polylinie), vorn in der
  // Fehlerfarbe; null = weg
  private trimmLinie: LineSegments2 | null = null;
  private trimmStuecke = 0;
  trimmSetzen(polylinien: readonly Float32Array[] | null) {
    if (this.trimmLinie) {
      this.hilfsGruppeEntfernen(this.trimmLinie);
      this.trimmLinie = null;
    }
    const liste = (polylinien ?? []).filter((p) => p.length >= 6);
    this.trimmStuecke = liste.length;
    if (!liste.length) return;
    this.trimmLinie = this.linien(segmente(liste), this.farben.fehler, 4, true);
    this.trimmLinie.renderOrder = 7;
    this.objektGruppe.add(this.trimmLinie);
  }
  private hilfsGruppeEntfernen(l: LineSegments2) {
    l.parent?.remove(l);
    l.geometry.dispose();
    const m = l.material as LineMaterial;
    m.dispose();
    const i = this.linienMaterialien.indexOf(m);
    if (i >= 0) this.linienMaterialien.splice(i, 1);
  }

  // Skizze: Linien je Zustand; Hilfselemente gestrichelt; gewählte Elemente in der Auswahlfarbe
  private skizzenDaten = new Map<string, SkizzenAnzeige>(); // für eine neue Farbwelt (farbenSetzen)
  skizzeSetzen(id: string, d: SkizzenAnzeige) {
    this.entfernenIntern(id);
    this.skizzenDaten.set(id, d);
    this.szeneLagen.set(id, EINS);
    const gruppe = new THREE.Group();
    gruppe.matrixAutoUpdate = false;
    const f = this.farben;
    const farbe = (t: SkizzenAnzeige["elemente"][number]["ton"]) => (!d.aktiv ? f.kurve : t === "fest" ? f.skizzeFest : t === "konflikt" ? f.fehler : f.skizzeFrei);
    const gruppen = new Map<string, { farbe: number; strich: boolean; breite: number; polylinien: Float32Array[] }>();
    for (const e of d.elemente) {
      const hell = d.aktiv && d.hervor?.has(e.n); // überfahrenes Symbol: vor der Auswahl, damit man sieht, wen es meint
      const gew = d.aktiv && d.gewaehlt?.has(e.n);
      const k = hell ? "hervor" : gew ? "auswahl" : `${e.ton}|${e.hilfs}`;
      let g = gruppen.get(k);
      if (!g) gruppen.set(k, (g = { farbe: hell ? f.hover : gew ? f.auswahl : farbe(e.ton), strich: e.hilfs && !gew && !hell, breite: hell ? 3.4 : d.aktiv ? 2.4 : 2, polylinien: [] }));
      g.polylinien.push(e.punkte);
    }
    let erste: LineSegments2 | null = null;
    for (const g of gruppen.values()) {
      const l = this.linien(segmente(g.polylinien), g.farbe, g.breite, d.aktiv);
      if (g.strich) {
        const m = l.material as LineMaterial;
        m.dashed = true;
        m.dashSize = 6;
        m.gapSize = 4;
        m.dashScale = 1;
        l.computeLineDistances();
      }
      l.userData = { objekt: id, art: "kurve" };
      gruppe.add(l);
      erste ??= l;
    }
    erste ??= this.linien([], f.kurve, 2, false);
    this.objektGruppe.add(gruppe);
    this.objekte.set(id, { art: "kurve", gruppe, linie: erste, polylinien: d.elemente.map((e) => e.punkte), tags: d.elemente.map((e) => e.n), skizze: { aktiv: d.aktiv } });
    if (!d.aktiv) this.einfaerben(id);
    this.sichtbarkeit(id);
  }

  linienSetzen(id: string, art: "kurve" | "region", polylinien: Float32Array[], flaeche?: Netz) {
    this.entfernenIntern(id);
    this.szeneLagen.set(id, EINS);
    const gruppe = new THREE.Group();
    gruppe.matrixAutoUpdate = false;
    const linie = this.linien(segmente(polylinien), art === "kurve" ? this.farben.kurve : this.farben.region, art === "kurve" ? 2 : 1, false);
    linie.userData = { objekt: id, art };
    gruppe.add(linie);
    let mesh: THREE.Mesh | undefined;
    if (flaeche) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(flaeche.positionen, 3));
      g.setIndex(new THREE.BufferAttribute(flaeche.indizes, 1));
      g.computeBoundsTree();
      mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: this.farben.region, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
      mesh.userData = { objekt: id, art };
      mesh.renderOrder = 2;
      gruppe.add(mesh);
    }
    this.objektGruppe.add(gruppe);
    this.objekte.set(id, { art, gruppe, linie, flaeche: mesh, polylinien });
    this.einfaerben(id);
    this.sichtbarkeit(id);
  }

  // Szenenstand von der Bindung; gezeigt wird er, solange keine Anzeige-Lage für das Objekt gilt
  platzierungSetzen(id: string, m: Matrix4) {
    if (!this.objekte.has(id)) return;
    this.szeneLagen.set(id, m);
    if (this.anzeigeLagen.has(id)) return;
    this.lageZeigen(id, m);
    this.auswahlKantenAktualisieren();
  }

  // Anzeige-Lagen (Ziehen, wartende Übernahmen): genau diese Objekte stehen woanders als im Szenenstand. Was
  // nicht mehr dabei ist, kehrt in den Szenenstand zurück. Nur Matrizen – kein Netz, kein Puffer.
  anzeigeLagenSetzen(lagen: ReadonlyMap<string, Matrix4>) {
    if (lagen.size === 0 && this.anzeigeLagen.size === 0) return; // der häufige Fall: jede Szenen- und Auswahländerung
    for (const id of this.anzeigeLagen.keys()) if (!lagen.has(id)) this.lageZeigen(id, this.szeneLagen.get(id) ?? EINS);
    this.anzeigeLagen = new Map(lagen);
    for (const [id, m] of lagen) this.lageZeigen(id, m);
    this.auswahlKantenAktualisieren();
  }

  // Nur die Anzeige – der Szenenstand bleibt
  private lageZeigen(id: string, m: Matrix4) {
    const d = this.objekte.get(id);
    if (!d) return;
    d.gruppe.matrix.fromArray(m);
    d.gruppe.matrixWorldNeedsUpdate = true;
  }

  entfernen(id: string) {
    this.entfernenIntern(id);
    if (this.hover.objekt === id || this.hoverGanz.has(id)) {
      this.hoverSetzen({});
      this.hoverNeu(); // was liegt jetzt unter der Maus?
    }
  }

  // Hover und Cursor im nächsten Bild an der letzten Mausstelle neu bewerten (Modus, Befehl, Sperre, Szene)
  private hoverNeu() {
    if (this.letzterZeiger && this.druck?.phase !== "zug") this.letzteBewegung = this.letzterZeiger;
  }

  // Die Maus ist nicht mehr über der Ansicht: stehenden Zeiger und Hover vergessen. Kommt vom Browser (pointerleave) und
  // von der Befehlssuche (bindung2.ts): Die deckt die Ansicht zu, ihr pointerleave kommt aber erst mit dem nächsten
  // Bild. Auf langsamen Rechnern war die Suche vorher wieder zu, der stehende Zeiger blieb – und wurde am Befehlsanfang
  // neu bewertet, mitten in getippte Maße hinein (Quader in die falsche Richtung, 1.1.1).
  zeigerVergessen() {
    this.letzteBewegung = null;
    this.letzterZeiger = null;
    if (this.druck?.phase !== "zug") this.hoverSetzen({});
    this.onVerlassen?.();
  }

  // Bewegung: die stehende Maus im nächsten Bild neu auswerten (Umschalt/Strg gewechselt, neue Zugebene oder Achse)
  neuAuswerten() {
    if (this.letzterZeiger) this.letzteBewegung = this.letzterZeiger;
  }

  private bewegungLaeuft() {
    return this.druck?.phase === "zug" || this.zugEbene !== null;
  }

  private entfernenIntern(id: string) {
    this.szeneLagen.delete(id);
    this.anzeigeLagen.delete(id);
    const d = this.objekte.get(id);
    if (!d) return;
    this.objektGruppe.remove(d.gruppe);
    this.entsorgen(d.gruppe);
    if (d.art === "koerper") this.geteiltesFreigeben(d.geteilt);
    if (d.art === "ebene") d.name.remove();
    this.objekte.delete(id);
    this.skizzenDaten.delete(id);
  }

  ids() {
    return [...this.objekte.keys()];
  }

  koerperAnzahl() {
    let n = 0;
    for (const d of this.objekte.values()) if (d.art === "koerper") n++;
    return n;
  }

  // Ausblenden, solange eine Vorschau das Objekt ersetzt: einzeln (vorschauErsetzt) und als Liste
  ausblenden(id: string | null) {
    const alt = this.ausgeblendet;
    this.ausgeblendet = id;
    if (alt) this.sichtbarkeit(alt);
    if (id) this.sichtbarkeit(id);
  }

  ausblendenListe(ids: readonly string[]) {
    const alt = this.ausgeblendetListe;
    this.ausgeblendetListe = new Set(ids);
    for (const id of new Set([...alt, ...ids])) this.sichtbarkeit(id);
  }

  private sichtbarkeit(id: string) {
    const d = this.objekte.get(id);
    if (d) d.gruppe.visible = id !== this.ausgeblendet && !this.ausgeblendetListe.has(id);
    if (d?.art === "ebene") d.name.hidden = !d.gruppe.visible;
  }

  // ── Konstruktionsebenen ────────────────────────────────────────────────────────────────────────────
  // Zeichnen bzw. aktualisieren; gleiche Daten bauen nichts neu (die Bindung ruft nach jeder Szenenänderung)
  ebeneSetzen(id: string, b: EbenenBild) {
    const schluessel = JSON.stringify([b.ebene, b.mitte, b.groesse, !!b.verwaist]);
    const alt = this.objekte.get(id);
    if (alt?.art === "ebene" && alt.schluessel === schluessel) {
      alt.name.textContent = b.name;
      alt.name.title = b.verwaist ? tr`verwaist – ${b.verwaist}` : "";
      return;
    }
    this.entfernenIntern(id);
    this.szeneLagen.set(id, EINS);
    const n = new THREE.Vector3(...b.ebene.normale).normalize();
    const x = new THREE.Vector3(...b.ebene.xRichtung).normalize();
    const y = n.clone().cross(x);
    const m = new THREE.Vector3(...b.mitte);
    const h = b.groesse / 2;
    const ecken = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, c]) => v3(m.clone().addScaledVector(x, a * h).addScaledVector(y, c * h)));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(ecken.flat(), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const flaeche = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: this.farben.ebene, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
    flaeche.userData = { objekt: id, art: "ebene" };
    flaeche.renderOrder = 3;
    const seg = [0, 1, 1, 2, 2, 3, 3, 0].flatMap((i) => ecken[i]);
    const rahmen = this.linien(seg, this.farben.ebene, 1.5, false);
    const lm = rahmen.material as LineMaterial;
    lm.transparent = true;
    lm.opacity = 0.7;
    if (b.verwaist) {
      lm.dashed = true;
      lm.dashSize = Math.max(0.5, b.groesse / 40);
      lm.gapSize = lm.dashSize * 0.8;
      rahmen.computeLineDistances();
    }
    rahmen.userData = { objekt: id, art: "ebene" };
    const gruppe = new THREE.Group();
    gruppe.matrixAutoUpdate = false;
    gruppe.add(flaeche, rahmen);
    this.objektGruppe.add(gruppe);
    const name = document.createElement("div");
    name.className = `ebene-name${b.verwaist ? " verwaist" : ""}`;
    name.textContent = b.name;
    name.title = b.verwaist ? tr`verwaist – ${b.verwaist}` : "";
    name.dataset.testid = `ebene-name-${id}`;
    this.container.appendChild(name);
    this.objekte.set(id, { art: "ebene", gruppe, ebenenFlaeche: flaeche, rahmen, ecken, ebene: b.ebene, name, schluessel });
    this.einfaerben(id);
    this.sichtbarkeit(id);
    this.ebenenNamenSetzen();
  }

  // Namen der Ebenen an ihrer Ecke (−x, +y), je Bild nachgeführt; liegt diese Ecke (samt Namen) außerhalb der Ansicht,
  // unter den Leisten oben (Auswahl-Modus, Ansichten), unter dem Achsenkreuz unten rechts oder während eines Befehls
  // unter den Schildern am Zeiger (Maß-/Zug-HUD rechts unterhalb, App2.tsx), an der nächsten freien – sonst ausgeblendet
  private ebenenNamenSetzen() {
    let r: DOMRect | null = null;
    let w: { x: number; y: number } | null = null;
    const z = this.befehlAktiv ? this.letzterZeiger : null;
    const frei = (x: number, y: number, b: number) =>
      (x + b <= w!.x || y + 16 <= w!.y) && (!z || x + b < z.clientX + 12 || x > z.clientX + 300 || y + 16 < z.clientY + 8 || y > z.clientY + 72);
    for (const d of this.objekte.values()) {
      if (d.art !== "ebene" || !d.gruppe.visible) continue;
      const ansicht = (r ??= this.container.getBoundingClientRect());
      w ??= this.wuerfelBereich();
      const breite = 7 * (d.name.textContent?.length ?? 8) + 6; // Monoschrift, ohne Layout zu lesen
      let q: { x: number; y: number } | null = null;
      for (const i of [3, 0, 2, 1]) {
        const p = this.projizieren(v3(new THREE.Vector3(...d.ecken[i]).applyMatrix4(d.gruppe.matrix)));
        const x = p ? p.x - ansicht.left + 4 : -1, y = p ? p.y - ansicht.top + 2 : -1;
        if (p && x >= 0 && y >= OBEN_FREI && x + breite <= ansicht.width && y + 16 <= ansicht.height && frei(p.x + 4, p.y + 2, breite)) {
          q = p;
          break;
        }
      }
      d.name.hidden = !q;
      if (!q) continue;
      const links = `${Math.round(q.x - ansicht.left + 4)}px`, oben = `${Math.round(q.y - ansicht.top + 2)}px`;
      if (d.name.style.left !== links) d.name.style.left = links;
      if (d.name.style.top !== oben) d.name.style.top = oben;
    }
  }

  // Rahmen einer Ebene im Umkreis von px Pixeln (Abstand zur Bildstrecke), mit Tiefe – null ohne
  private naechsterRahmen(e: { clientX: number; clientY: number }, px: number): { objekt: string; p: Vec3; tiefe: number; d: EbenenDarstellung } | null {
    let best: { objekt: string; p: Vec3; tiefe: number; d: EbenenDarstellung; abstand: number } | null = null;
    for (const [id, d] of this.objekte) {
      if (d.art !== "ebene" || !this.pickbar(id, d)) continue;
      const w = d.ecken.map((p) => new THREE.Vector3(...p).applyMatrix4(d.gruppe.matrix));
      for (let i = 0; i < 4; i++) {
        const a = w[i], b = w[(i + 1) % 4];
        const pa = this.projizieren(v3(a)), pb = this.projizieren(v3(b));
        if (!pa || !pb) continue;
        const dx = pb.x - pa.x, dy = pb.y - pa.y, l2 = dx * dx + dy * dy;
        const s = l2 > 0 ? Math.max(0, Math.min(1, ((e.clientX - pa.x) * dx + (e.clientY - pa.y) * dy) / l2)) : 0;
        const abstand = Math.hypot(pa.x + s * dx - e.clientX, pa.y + s * dy - e.clientY);
        if (abstand < px && (!best || abstand < best.abstand)) {
          const p = a.clone().lerp(b, s);
          best = { objekt: id, p: v3(p), tiefe: this.tiefeVon(p), d, abstand };
        }
      }
    }
    return best;
  }

  // mehrere Vorschaukörper, je mit Matrix und Stil (Hilfsfarben aus den Tokens). Gleiches Netz und gleicher Stil
  // an derselben Stelle bleiben stehen und bekommen nur die neue Matrix – eine Kopie, die der Maus folgt, kostet je
  // Bild nur Matrizen.
  vorschauListeSetzen(neu: readonly { netz: Netz; matrix: Matrix4 | null; stil: VorschauStil }[]) {
    const alt = this.vorschauEintraege;
    const aus: typeof alt = [];
    for (let i = 0; i < Math.max(alt.length, neu.length); i++) {
      const a = alt[i], n = neu[i];
      if (a && n && a.netz === n.netz && a.stil === n.stil) {
        if (a.matrix !== n.matrix) {
          a.gruppe.matrix.fromArray(n.matrix ?? EINS);
          a.gruppe.matrixWorldNeedsUpdate = true;
          a.matrix = n.matrix;
        }
        aus.push(a);
        continue;
      }
      if (a) {
        this.vorschauListeGruppe.remove(a.gruppe);
        this.entsorgen(a.gruppe);
      }
      if (!n) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(n.netz.positionen, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(n.netz.normalen, 3));
      g.setIndex(new THREE.BufferAttribute(n.netz.indizes, 1));
      const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.05, transparent: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
      const kanten = this.linien(segmente(n.netz.kanten.map((k) => k.punkte)), this.farben.vorschau, 1.6);
      const gruppe = new THREE.Group();
      gruppe.matrixAutoUpdate = false;
      gruppe.matrix.fromArray(n.matrix ?? EINS);
      gruppe.add(mesh, kanten);
      this.vorschauListeGruppe.add(gruppe);
      const e = { netz: n.netz, stil: n.stil, gruppe, mesh, kanten, matrix: n.matrix };
      this.vorschauFaerben(e);
      aus.push(e);
    }
    this.vorschauEintraege = aus;
  }

  // Stil → Farbe: Vorschau und Kopie in der Auswahlfarbe (aufgehellt wie die Einzel-Vorschau), Ziel, Werkzeug und
  // Berührung in ihren Token-Farben
  private vorschauFaerben(e: { stil: VorschauStil; mesh: THREE.Mesh; kanten: LineSegments2 }) {
    const f = this.farben;
    const farbe = e.stil === "ziel" ? f.ziel : e.stil === "werkzeug" ? f.werkzeug : e.stil === "beruehrung" ? f.beruehrung : f.auswahl;
    const m = e.mesh.material as THREE.MeshStandardMaterial;
    m.color.setHex(farbe).lerp(new THREE.Color(0xffffff), 0.5);
    m.opacity = e.stil === "vorschau" ? 0.85 : 0.6;
    (e.kanten.material as LineMaterial).color.setHex(farbe);
  }

  // Gesperrte Achse beim Ziehen: Linie durch die Basis in der Achsfarbe (null = keine)
  achsLinieSetzen(a: { ursprung: Vec3; richtung: Vec3 } | null) {
    if (!a) return void (this.achsLinie.visible = false);
    const r = new THREE.Vector3(...a.richtung).normalize();
    const o = new THREE.Vector3(...a.ursprung);
    const l = 5000;
    this.linienAktualisieren(this.achsLinie, [o.x - r.x * l, o.y - r.y * l, o.z - r.z * l, o.x + r.x * l, o.y + r.y * l, o.z + r.z * l]);
    const farbe = Math.abs(r.x) > 0.9 ? this.farben.achseX : Math.abs(r.y) > 0.9 ? this.farben.achseY : this.farben.achseZ;
    (this.achsLinie.material as LineMaterial).color.setHex(farbe);
  }

  // Drehen: Sektor als Strecken (je zwei Punkte) in der Farbe der Drehachse; null = keiner
  sektorSetzen(s: { achse: "x" | "y" | "z"; strecken: readonly Vec3[] } | null) {
    this.linienAktualisieren(this.sektorLinie, s ? s.strecken.flat() : []);
    if (s) (this.sektorLinie.material as LineMaterial).color.setHex(s.achse === "x" ? this.farben.achseX : s.achse === "y" ? this.farben.achseY : this.farben.achseZ);
  }

  // Blickrichtung (vom Ziel zur Kamera, Einheitsvektor) – für die Zugebene bei flachem Blick
  blickRichtung(): Vec3 {
    return v3(this.kamera.getWorldDirection(new THREE.Vector3()).negate());
  }

  // Ursprung des Gizmos (Mitte der Unterseite der angezeigten Auswahl), null wenn es nicht sichtbar ist
  gizmoUrsprung(): Vec3 | null {
    return this.gizmo.gruppe.visible ? v3(this.gizmo.gruppe.position) : null;
  }

  vorschauSetzen(netz: Netz | null, platzierung: Matrix4 | null = null) {
    for (const c of [...this.vorschau.children]) this.entsorgen(c);
    this.vorschau.clear();
    this.vorschau.matrixAutoUpdate = false;
    this.vorschau.matrix.fromArray(platzierung ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    this.vorschau.matrixWorldNeedsUpdate = true;
    if (!netz) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(netz.positionen, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(netz.normalen, 3));
    g.setIndex(new THREE.BufferAttribute(netz.indizes, 1));
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xcfb8f2, roughness: 0.5, metalness: 0.05, transparent: true, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    this.vorschau.add(mesh, this.linien(segmente(netz.kanten.map((k) => k.punkte)), this.farben.vorschau, 1.6));
  }

  hilfslinienSetzen(polylinien: Vec3[][]) {
    for (const c of [...this.hilfen.children]) if (c.userData.hilfslinie) {
      this.hilfen.remove(c);
      this.entsorgen(c);
    }
    for (const p of polylinien) {
      if (p.length < 2) continue;
      const g = new LineGeometry();
      g.setPositions(p.flat());
      const m = new LineMaterial({ color: this.farben.hilfe, linewidth: 2, depthTest: false, transparent: true, dashed: false });
      m.resolution.set(this.container.clientWidth, this.container.clientHeight);
      this.linienMaterialien.push(m);
      const l = new Line2(g, m);
      l.computeLineDistances();
      l.renderOrder = 8;
      l.userData.hilfslinie = true;
      this.hilfen.add(l);
    }
  }

  // farbige Hilfslinien – Farbe aus den Tokens je Rolle (hilfen.ts HilfsFarbe)
  farbigeLinienSetzen(linien: readonly HilfsLinie[]) {
    for (const c of [...this.hilfen.children]) if (c.userData.farbig) {
      this.hilfen.remove(c);
      this.entsorgen(c);
    }
    const ton: Record<HilfsLinie["farbe"], number> = { fuge: this.farben.achseY, laengsfuge: this.farben.achseZ, fehler: this.farben.fehler, hinweis: this.farben.rasterGrob };
    for (const x of linien) {
      if (x.punkte.length < 2) continue;
      const g = new LineGeometry();
      g.setPositions(x.punkte.flat());
      const m = new LineMaterial({ color: ton[x.farbe], linewidth: 2.5, depthTest: false, transparent: true, dashed: false });
      m.resolution.set(this.container.clientWidth, this.container.clientHeight);
      this.linienMaterialien.push(m);
      const l = new Line2(g, m);
      l.computeLineDistances();
      l.renderOrder = 9;
      l.userData.farbig = true;
      this.hilfen.add(l);
    }
  }

  // Hilfspunkte (z. B. Scharnier-Anschlag): feste Bildschirmgröße, immer sichtbar, in der Berührungsfarbe
  hilfspunkteSetzen(punkte: readonly Vec3[]) {
    for (const c of [...this.hilfen.children]) if (c.userData.hilfspunkt) {
      this.hilfen.remove(c);
      this.entsorgen(c);
    }
    if (!punkte.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(punkte.flat()), 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ color: this.farben.beruehrung, size: 11, sizeAttenuation: false, depthTest: false, transparent: true }));
    p.renderOrder = 10;
    p.userData.hilfspunkt = true;
    this.hilfen.add(p);
  }

  // ── Hervorhebung ───────────────────────────────────────────────────────
  hervorhebungSetzen(h: Hervorhebung) {
    const alt = this.hervorhebung;
    this.hervorhebung = h;
    for (const id of new Set([...alt.objekte, ...h.objekte, ...alt.flaechen.keys(), ...h.flaechen.keys()])) this.einfaerben(id);
    this.auswahlKantenAktualisieren();
  }

  // Ein Flächenwechsel auf demselben Körper ändert im Körper-Modus nichts: dasselbe Hover-Ziel (hoverZiel) kommt
  // hier gar nicht erst an. Als Ganzes überfahren tönt alle Verbund-Mitglieder (Gruppe).
  private hoverSetzen(h: Hover) {
    const alt = this.hover;
    if (alt.objekt === h.objekt && alt.flaeche === h.flaeche && alt.kante === h.kante) return;
    this.hover = h;
    const altGanz = this.hoverGanz;
    this.hoverGanz = new Set(hoverArt(h) === "ganz" ? (this.verbundKarte.get(h.objekt!) ?? [h.objekt!]) : []);
    if (hoverArt(h) === "ganz") this.hoverGanz.add(h.objekt!);
    for (const id of new Set([...altGanz, ...this.hoverGanz, ...(alt.objekt ? [alt.objekt] : []), ...(h.objekt ? [h.objekt] : [])])) this.einfaerben(id);
    const k = h.objekt && h.kante !== undefined ? this.weltKante(h.objekt, h.kante) : null;
    this.linienAktualisieren(this.hoverKante, k ? segmente([k]) : []);
  }

  private tonVon(id: string): Ton {
    return this.hervorhebung.objekte.has(id) ? "auswahl" : this.hoverGanz.has(id) ? "hover" : null;
  }

  private einfaerben(id: string) {
    const d = this.objekte.get(id);
    if (!d) return;
    const ton = this.tonVon(id);
    if (d.art === "ebene") {
      const lm = d.rahmen.material as LineMaterial;
      lm.color.setHex(ton === "auswahl" ? this.farben.auswahl : ton === "hover" ? this.farben.hover : this.farben.ebene);
      lm.linewidth = ton ? 2.4 : 1.5;
      lm.opacity = ton ? 1 : 0.7;
      const fm = d.ebenenFlaeche.material as THREE.MeshBasicMaterial;
      fm.color.setHex(ton === "auswahl" ? this.farben.auswahl : this.farben.ebene);
      fm.opacity = ton === "auswahl" ? 0.2 : ton === "hover" ? 0.15 : 0.1;
      d.name.classList.toggle("an", !!ton);
      return;
    }
    if (d.art !== "koerper" && d.skizze?.aktiv) return; // aktive Skizze: je Element eingefärbt (skizzeSetzen)
    if (d.art !== "koerper" && d.skizze) {
      for (const l of d.gruppe.children) {
        const m = (l as LineSegments2).material as LineMaterial;
        m.color.setHex(ton === "auswahl" ? this.farben.auswahl : ton === "hover" ? this.farben.hover : this.farben.kurve);
        m.linewidth = ton ? 3 : 2;
      }
      return;
    }
    if (d.art !== "koerper") {
      const m = d.linie.material as LineMaterial;
      m.color.setHex(ton === "auswahl" ? this.farben.auswahl : ton === "hover" ? this.farben.hover : d.art === "kurve" ? this.farben.kurve : this.farben.region);
      m.linewidth = ton ? 3 : d.art === "kurve" ? 2 : 1;
      if (d.flaeche) (d.flaeche.material as THREE.MeshBasicMaterial).color.setHex(this.farben.region);
      if (d.flaeche) (d.flaeche.material as THREE.MeshBasicMaterial).opacity = ton === "auswahl" ? 0.32 : ton === "hover" ? 0.2 : 0.08;
      return;
    }
    d.faerbung.setzen(ton, { gewaehlt: this.hervorhebung.flaechen.get(id), hover: this.hover.objekt === id ? this.hover.flaeche : undefined }, this.farben, this.farbStand);
  }

  // Körper für den Umriss: als Ganzes überfahren bzw. gewählt (Flächen/Kanten zeigen ihre eigene Tönung)
  private umrissZiele(): { hover: THREE.Mesh[]; auswahl: THREE.Mesh[] } {
    const meshes = (ids: Iterable<string>) => {
      const aus: THREE.Mesh[] = [];
      for (const id of ids) {
        const d = this.objekte.get(id);
        if (d?.art === "koerper") aus.push(d.mesh);
      }
      return aus;
    };
    return { hover: meshes(this.hoverGanz), auswahl: meshes(this.hervorhebung.objekte) };
  }

  // Testschnittstelle (anmelden2.ts) und Fehlersuche: Hover, Töne, Cursor, Puffer-Uploads, Umriss
  diagnose(): AnsichtDiagnose {
    const art = hoverArt(this.hover);
    const getoent: Record<string, Exclude<Ton, null>> = {};
    for (const [id, d] of this.objekte) if (d.art === "koerper" && d.faerbung.aktuellerTon) getoent[id] = d.faerbung.aktuellerTon;
    return {
      modus: this.modus,
      hover: art ? { objekt: this.hover.objekt!, art, ...(art !== "ganz" && { tag: art === "kante" ? this.hover.kante : this.hover.flaeche }) } : null,
      getoent,
      cursor: this.renderer.domElement.style.cursor,
      farbUploads: this.farbUploads,
      umriss: this.umriss.zustand(),
      gizmo: this.gizmo.gruppe.visible,
      zug: { ...this.zugMessung(), laeuft: this.druck?.phase === "zug" },
      vorschau: {
        anzahl: this.vorschauEintraege.length,
        matrizen: this.vorschauEintraege.map((e) => e.gruppe.matrix.toArray() as Matrix4),
        stile: this.vorschauEintraege.map((e) => e.stil),
        ausgeblendet: [...this.objekte].filter(([, d]) => !d.gruppe.visible).map(([id]) => id),
      },
      netzkoerper: [...this.objekte].flatMap(([id, d]) => (d.art === "koerper" && d.netzkoerper ? [{ id, dreiecke: d.netz.indizes.length / 3, kanten: d.kantenDa ? (d.kanten.geometry.getAttribute("instanceStart")?.count ?? 0) : 0, matrix: d.gruppe.matrix.toArray() as Matrix4 }] : [])),
      skizzen: [...this.objekte].flatMap(([id, d]) => (d.art === "kurve" && d.skizze ? [{ id, aktiv: d.skizze.aktiv, elemente: d.polylinien.length, farben: d.gruppe.children.map((l) => ((l as LineSegments2).material as LineMaterial).color.getHex()), sichtbar: d.gruppe.visible }] : [])),
      trimm: this.trimmLinie ? { punkte: (this.trimmLinie.geometry.getAttribute("instanceStart")?.count ?? 0) + 1, stuecke: this.trimmStuecke, farbe: (this.trimmLinie.material as LineMaterial).color.getHex() } : null,
      ebenen: [...this.objekte].flatMap(([id, d]) => (d.art === "ebene" ? [{ id, ecken: d.ecken.map((p) => v3(new THREE.Vector3(...p).applyMatrix4(d.gruppe.matrix))), verwaist: (d.rahmen.material as LineMaterial).dashed, sichtbar: d.gruppe.visible }] : [])),
      raster: { linien: this.bett.visible && this.raster.material.uniforms.rasterAn.value > 0, achsen: this.bett.visible, schritt: this.rasterSchrittZuletzt },
      ortho: this.orthoWert,
      direkt: { wand: this.direkt.griffPunkt("wand"), kante: this.direkt.griffPunkt("kante") },
      id: this.ansichtNr,
      leere: this.renderer.getClearColor(new THREE.Color()).getHex(),
      farben: { ...this.farben },
      schnitt: { z: this.schnittHoehe, deckel: this.kappe.deckelAnzahl, bereich: this.bereichZuletzt },
      baugruppe: {
        koerper: this.koerperAnzahl(),
        geteilteNetze: this.geteilteZahl,
        ...this.kleinStand,
        huellen: [...this.objekte].flatMap(([id, d]) => (d.art === "koerper" && d.huelle ? [{ id, art: d.huelle, dreiecke: d.netz.indizes.length / 3 }] : [])),
      },
    };
  }

  private zugGemessen(ms: number) {
    this.zugZeiten[this.zugPos] = ms;
    this.zugPos = (this.zugPos + 1) % this.zugZeiten.length;
    if (this.zugPos === 0) this.zugVoll = true;
  }

  private zugMessung(): ZugMessung {
    const s = (this.zugVoll ? this.zugZeiten.slice() : this.zugZeiten.slice(0, this.zugPos)).sort();
    const q = (x: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(x * s.length))] : 0);
    return { anzahl: s.length, median: q(0.5), p95: q(0.95), max: s.length ? s[s.length - 1] : 0 };
  }

  private weltKante(id: string, tag: Tag): Float32Array | null {
    const d = this.objekte.get(id);
    if (d?.art !== "koerper") return null;
    const p = d.kantenPolylinien.get(tag);
    if (!p) return null;
    const m = d.gruppe.matrix;
    const out = new Float32Array(p.length);
    const v = new THREE.Vector3();
    for (let i = 0; i < p.length; i += 3) v.set(p[i], p[i + 1], p[i + 2]).applyMatrix4(m).toArray(out, i);
    return out;
  }

  private auswahlKantenAktualisieren() {
    const ps: Float32Array[] = [];
    for (const [id, tags] of this.hervorhebung.kanten) for (const t of tags) {
      const k = this.weltKante(id, t);
      if (k) ps.push(k);
    }
    this.linienAktualisieren(this.auswahlKanten, segmente(ps));
  }

  private linienAktualisieren(l: LineSegments2, seg: number[]) {
    l.visible = seg.length > 0;
    if (!seg.length) return;
    l.geometry.dispose();
    const g = new LineSegmentsGeometry();
    g.setPositions(seg);
    l.geometry = g;
  }

  // ── Treffer ────────────────────────────────────────────────────────────
  private ndc(e: { clientX: number; clientY: number }) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  treffer(e: { clientX: number; clientY: number }): Treffer {
    this.raycaster.setFromCamera(this.ndc(e), this.kamera);
    const ray = this.raycaster.ray;
    const t: Treffer = {
      art: "leer",
      p: [0, 0, 0],
      strahl: { ursprung: v3(ray.origin), richtung: v3(ray.direction) },
      bildschirm: { x: e.clientX, y: e.clientY },
      mod: { umschalt: this.umschalt, strg: this.strg, alt: this.alt },
    };
    // Bewegung (Ziehen, G): nur der Punkt auf der Achse bzw. der Zugebene – kein Körper-Pick (Fang an fremden Punkten
    // kommt später). Kein Messwert, wenn der Strahl die Ebene nicht schneidet bzw. fast entlang der Achse blickt
    // (dort bestimmten wenige Pixel Hunderte Millimeter) – dann fehlt roh, der Wert bleibt stehen.
    if (this.zugEbene) {
      const a = this.achse;
      const u = new THREE.Vector3(...(a ? a.ursprung : this.zugEbene.ursprung));
      const r = a ? new THREE.Vector3(...a.richtung).normalize() : null;
      const roh = r ? (Math.abs(ray.direction.dot(r)) < GRENZE_ACHSE ? zugRohwert(ray, u, { achse: r }) : null) : zugRohwert(ray, u, { normale: new THREE.Vector3(...this.zugEbene.normale) });
      if (roh) {
        t.art = "bett";
        t.p = v3(u.add(roh));
        t.roh = t.p;
      }
      return t;
    }
    // Ziehen entlang einer Achse: nächster Punkt der Achse zum Mausstrahl
    if (this.achse) {
      const a = new THREE.Vector3(...this.achse.ursprung), d = new THREE.Vector3(...this.achse.richtung).normalize();
      const w0 = ray.origin.clone().sub(a);
      const b = ray.direction.dot(d), dd = ray.direction.dot(w0), ee = d.dot(w0);
      const nenner = 1 - b * b;
      if (Math.abs(b) >= GRENZE_ACHSE || Math.abs(nenner) < 1e-9) return t;
      const s = (ee - b * dd) / nenner;
      if (!Number.isFinite(s)) return t;
      const begrenzt = Math.max(-MAX_ABSTAND, Math.min(MAX_ABSTAND, s));
      t.art = "bett";
      t.p = v3(a.addScaledVector(d, begrenzt));
      return t;
    }
    // 1. Kanten/Kurven per Bildschirmabstand (Kanten-Modus: Kanten bevorzugen, sonst nur bei sehr knappen Treffern)
    const kantenModus = this.modus === "kante";
    const linie = this.naechsteLinie(e, kantenModus ? 7 : 4);
    // 2. Flächen per Strahl
    // Konstruktionsebenen: im Körper-Modus und während eines Befehls (Zeichnen auf ihr, Bezug wählen) – im Flächen-
    // und Kanten-Modus stünden ihre Rahmen den Flächen im Weg
    const ebenenPickbar = this.modus === "koerper" || this.befehlAktiv;
    const meshes: THREE.Object3D[] = [];
    for (const [id, d] of this.objekte) {
      if (!this.pickbar(id, d)) continue;
      if (d.art === "koerper") meshes.push(d.mesh);
      else if (d.art === "ebene") ebenenPickbar && meshes.push(d.ebenenFlaeche);
      else if (d.flaeche) meshes.push(d.flaeche);
    }
    const schnittZ = this.schnittHoehe;
    const hits: SchnittHit[] = schnittZ === null ? this.raycaster.intersectObjects(meshes, false) : this.schnittTreffer(meshes, schnittZ);
    const koerperHit = hits.find((h) => h.object.userData.art === "koerper");
    const regionHit = hits.find((h) => h.object.userData.art === "region");
    const ebeneHit = hits.find((h) => h.object.userData.art === "ebene");
    if (linie && (!koerperHit || linie.vorn || linie.tiefe <= koerperHit.distance + 1e-3 || kantenModus)) {
      t.art = linie.art;
      t.objekt = linie.objekt;
      if (linie.art === "koerper" || linie.tag !== undefined) t.kante = linie.tag; // Skizzen: Element-Nummer
      t.p = linie.p;
      return t;
    }
    // Rahmen einer Konstruktionsebene (6 px) – vor einem Körper nur, wenn er davor liegt, und nicht hinter der
    // Füllung einer anderen Ebene, die hier gälte (kein Körper, keine Region im Strahl): Wer mitten auf eine schräge
    // Ebene klickt, zeichnet auf ihr, auch wenn der Rahmen einer tieferen Ebene durchscheint
    const ebenenTreffer = (id: string, p: Vec3, d: EbenenDarstellung) => {
      t.art = "ebene";
      t.objekt = id;
      t.p = p;
      const m = d.gruppe.matrix;
      const o = new THREE.Vector3(...d.ebene.ursprung).applyMatrix4(m);
      const n = new THREE.Vector3(...d.ebene.normale).transformDirection(m);
      t.normale = v3(n);
      t.ebene = { ursprung: v3(o), normale: v3(n), xRichtung: v3(new THREE.Vector3(...d.ebene.xRichtung).transformDirection(m)) };
      return t;
    };
    const rahmen = kantenModus || !ebenenPickbar ? null : this.naechsterRahmen(e, 6);
    const fuellungDavor = !!rahmen && !koerperHit && !regionHit && !!ebeneHit && ebeneHit.object.userData.objekt !== rahmen.objekt && ebeneHit.distance < rahmen.tiefe - 1e-3;
    if (rahmen && (!koerperHit || rahmen.tiefe <= koerperHit.distance + 1e-3) && !fuellungDavor) return ebenenTreffer(rahmen.objekt, rahmen.p, rahmen.d);
    if (koerperHit) {
      const id = koerperHit.object.userData.objekt as string;
      const d = this.objekte.get(id) as KoerperDarstellung;
      t.art = "koerper";
      t.objekt = id;
      t.p = v3(koerperHit.point);
      if (koerperHit.kappe) {
        t.normale = [0, 0, 1]; // Klick auf die Schnittfläche: der Körper dahinter, ohne Fläche
        return t;
      }
      const idx = (koerperHit.faceIndex ?? 0) * 3;
      t.flaeche = d.netz.flaechen.find((f) => idx >= f.start && idx < f.start + f.anzahl)?.tag;
      if (koerperHit.face) t.normale = v3(koerperHit.face.normal.clone().transformDirection(d.gruppe.matrixWorld));
      return t;
    }
    if (regionHit) {
      t.art = "region";
      t.objekt = regionHit.object.userData.objekt;
      t.p = v3(regionHit.point);
      return t;
    }
    // Füllung einer Konstruktionsebene (nur, wo kein Körper und keine Region liegt)
    if (ebeneHit) {
      const id = ebeneHit.object.userData.objekt as string;
      return ebenenTreffer(id, v3(ebeneHit.point), this.objekte.get(id) as EbenenDarstellung);
    }
    // 3. Zeichenebene (Bett bzw. die Ebene des laufenden Zeichenbefehls)
    const n = new THREE.Vector3(...this.ebene.normale);
    const ebene = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...this.ebene.ursprung));
    const p = ray.intersectPlane(ebene, new THREE.Vector3());
    if (p) {
      const abstand = p.distanceTo(ray.origin);
      const steilheit = Math.abs(ray.direction.dot(n));
      const basisAbstand = Math.max(2500, this.steuerung.getPosition(new THREE.Vector3()).distanceTo(this.steuerung.getTarget(new THREE.Vector3())) * 8);
      if (abstand <= MAX_ABSTAND && (steilheit >= 0.03 || abstand <= basisAbstand)) {
        t.art = "bett";
        t.p = v3(p);
        t.ebene = this.ebene;
      }
    }
    return t;
  }

  // Treffer mit Schnitt: was über dem Schnitt liegt, ist weg und wird übergangen; der Deckel ist nicht treffbar,
  // der Strahl meint den Körper dahinter. Steckt der Strahl hinter der Schnittebene im Körper (er trat über dem Schnitt
  // ein), ist der Treffer die Schnittfläche selbst: ein Treffer auf der Ebene am Körper, ohne Fläche. Dafür trifft der
  // Strahl Körper doppelseitig und ohne „nur der erste Treffer“.
  private schnittTreffer(meshes: THREE.Object3D[], z: number, strahl: THREE.Raycaster = this.raycaster): SchnittHit[] {
    const r = strahl as THREE.Raycaster & { firstHitOnly?: boolean };
    const vorher = r.firstHitOnly;
    const seiten = new Map<THREE.Material, THREE.Side>();
    for (const m of meshes) {
      const mat = (m as THREE.Mesh).material as THREE.Material;
      if (m.userData.art === "koerper" && !seiten.has(mat)) {
        seiten.set(mat, mat.side);
        mat.side = THREE.DoubleSide;
      }
    }
    r.firstHitOnly = false;
    let alle: THREE.Intersection[];
    try {
      alle = r.intersectObjects(meshes, false);
    } finally {
      r.firstHitOnly = vorher;
      for (const [mat, seite] of seiten) mat.side = seite;
    }
    const ray = r.ray;
    const drin = new Map<THREE.Object3D, boolean>(); // der Strahl steckt (über dem Schnitt eingetreten) im Körper
    const aus: SchnittHit[] = [];
    for (const h of alle) {
      const art = h.object.userData.art;
      if (art !== "koerper") {
        if (art === "ebene" || !oberhalb(z, h.point.z)) aus.push(h); // Ebenen werden nicht geschnitten
        continue;
      }
      const rueck = !!h.face && h.face.normal.clone().transformDirection(h.object.matrixWorld).dot(ray.direction) > 0;
      const ueber = oberhalb(z, h.point.z);
      if (!rueck) {
        drin.set(h.object, ueber);
        if (!ueber) aus.push(h);
      } else if (ueber) drin.set(h.object, false);
      else if (drin.get(h.object) || (!drin.has(h.object) && oberhalb(z, ray.origin.z))) {
        // (zweiter Fall: erster Treffer am Körper ist eine Rückseite – der Strahl beginnt in ihm, über dem Schnitt;
        // so steht die Kamera, wenn man nah an die Schnittfläche heranzoomt)
        drin.set(h.object, false);
        const k = strahlAufSchnitt([ray.origin.x, ray.origin.y, ray.origin.z], [ray.direction.x, ray.direction.y, ray.direction.z], z);
        if (k && k.t < h.distance) aus.push({ distance: k.t, point: new THREE.Vector3(...k.p), object: h.object, kappe: true });
      }
    }
    return aus.sort((a, b) => a.distance - b.distance);
  }

  private naechsteLinie(e: { clientX: number; clientY: number }, px: number): { art: TrefferArt; objekt: string; tag?: Tag; p: Vec3; tiefe: number; vorn?: boolean } | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    let best: { art: TrefferArt; objekt: string; tag?: Tag; p: Vec3; tiefe: number; d: number; vorn?: boolean } | null = null;
    // vorn: Elemente der aktiven Skizze gewinnen gegen alles, was nicht auch vorn ist
    const pruefen = (id: string, art: TrefferArt, tag: Tag | undefined, p: Float32Array, m: THREE.Matrix4, vorn = false) => {
      for (let i = 0; i + 5 < p.length; i += 3) {
        a.set(p[i], p[i + 1], p[i + 2]).applyMatrix4(m);
        b.set(p[i + 3], p[i + 4], p[i + 5]).applyMatrix4(m);
        const wa = a.clone(), wb = b.clone();
        if (oberhalb(this.schnittHoehe, wa.z) || oberhalb(this.schnittHoehe, wb.z)) continue; // über dem Schnitt: weg
        a.project(this.kamera);
        b.project(this.kamera);
        if (a.z > 1 || b.z > 1) continue;
        const ax = ((a.x + 1) / 2) * r.width, ay = ((1 - a.y) / 2) * r.height;
        const bx = ((b.x + 1) / 2) * r.width, by = ((1 - b.y) / 2) * r.height;
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
        const s = l2 > 0 ? Math.max(0, Math.min(1, ((mx - ax) * dx + (my - ay) * dy) / l2)) : 0;
        const d = Math.hypot(ax + s * dx - mx, ay + s * dy - my);
        if (d < px && (!best || (vorn && !best.vorn) || (vorn === !!best.vorn && d < best.d))) {
          const w = wa.lerp(wb, s);
          best = { art, objekt: id, tag, p: v3(w), tiefe: this.tiefeVon(w), d, vorn };
        }
      }
    };
    for (const [id, d] of this.objekte) {
      if (!this.pickbar(id, d)) continue;
      if (d.art === "koerper") {
        if (this.modus !== "kante") continue;
        for (const [tag, p] of d.kantenPolylinien) pruefen(id, "koerper", tag, p, d.gruppe.matrix);
      } else if (d.art === "kurve") d.polylinien.forEach((p, i) => pruefen(id, "kurve", d.tags?.[i], p, d.gruppe.matrix, d.skizze?.aktiv));
    }
    return best;
  }

  // Sichtbar und nicht übergangen (gezogen)
  private pickbar(id: string, d: Darstellung) {
    return d.gruppe.visible && !this.ignorieren.has(id);
  }

  // ── Ereignisse ─────────────────────────────────────────────────────────
  private ereignisse() {
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", (e) => {
      this.modAus(e);
      const d = this.druck;
      if (d) {
        if (e.pointerId !== d.zeiger) return; // zweiter Zeiger (Finger, Stift): gehört nicht zum Druck
        if (e.button === 2 && d.phase === "zug") {
          // rechte Taste während des Zugs: Abbruch, das spätere Loslassen tut nichts
          d.phase = "verbraucht";
          this.zugAnzeigeEnde();
          this.onZugAbbruch?.();
          return;
        }
        if (e.button !== 0 || d.knopf !== 0) return;
        this.zeigerAbbruch(); // derselbe Zeiger drückt links neu: sein Loslassen ging verloren – alten Druck verwerfen
      }
      if (e.button === 2 && rechtsFuerKamera(mausPreset.peek())) return; // Plasticity: rechte Taste dreht die Kamera
      if (e.button !== 0 && e.button !== 2) return; // mittlere Taste: Kamera
      const t0 = e.button === 0 ? this.treffer(e) : null;
      const neu = { zeiger: e.pointerId, knopf: e.button, x: e.clientX, y: e.clientY, griff: null as GriffArt | DirektArt | null, t0, mod: this.modJetzt(), phase: "offen" as DruckPhase };
      if (e.button === 0) {
        el.setPointerCapture(e.pointerId);
        // Klick in den Ansichtswürfel dreht die Ansicht (eigener Hörer unten) – kein Klick, kein Zug, Auswahl bleibt
        if (this.imWuerfel(e)) neu.phase = "verbraucht";
        else neu.griff = this.gizmoTreffer(e);
      }
      this.druck = neu;
    });
    el.addEventListener("pointermove", (e) => {
      this.modAus(e);
      this.letzteBewegung = e;
      this.letzterZeiger = e;
      const d = this.druck;
      if (!d || e.pointerId !== d.zeiger) return;
      if (d.phase === "zug" && (e.buttons & 2) !== 0) {
        // Rechte Taste dazu (Akkord: kommt als pointermove, nicht als pointerdown) – Abbruch wie Esc
        d.phase = "verbraucht";
        this.zugAnzeigeEnde();
        this.onZugAbbruch?.();
        return;
      }
      if (d.knopf === 0 && e.pointerType === "mouse" && (e.buttons & 1) === 0) {
        // Linke Taste nicht mehr gedrückt, ohne dass pointerup kam: im Akkord (zweite Taste noch unten) meldet der
        // Browser das Loslassen als pointermove mit button 0 → wie Loslassen; sonst ging es verloren → verwerfen
        if (e.button === 0) this.loslassen(e);
        else this.zeigerAbbruch();
        return;
      }
      const weit = Math.hypot(e.clientX - d.x, e.clientY - d.y) > ZUG_SCHWELLE;
      if (d.phase === "offen" && weit) {
        if (d.knopf === 2) d.phase = "verbraucht"; // rechts gezogen: kein Kontextklick
        else if (d.t0) {
          d.phase = this.onZugStart?.({ art: d.griff ? "griff" : "koerper", ...(d.griff && { griff: d.griff }), treffer: d.t0, mod: d.mod }) ?? "rechteck";
          if (d.phase === "zug") {
            this.zugPos = 0; // Messung je Zug
            this.zugVoll = false;
            this.griffeHervorheben(null, d.griff);
            this.hoverSetzen({});
            this.renderer.domElement.style.cursor = "grabbing";
          } else if (d.griff && d.phase !== "klick") d.phase = "verbraucht"; // Griff ohne Zug: nie Rechteck, nie Klick
        }
      }
      if (d.phase === "kamera") {
        // Drehen wie camera-controls mit der Maus (eine Bildhöhe = eine Umdrehung); Touch dreht camera-controls selbst
        const v = d.vorher ?? { x: d.x, y: d.y };
        d.vorher = { x: e.clientX, y: e.clientY };
        const h = this.renderer.domElement.clientHeight || 1;
        if (e.pointerType !== "touch") void this.steuerung.rotate((-2 * Math.PI * (e.clientX - v.x)) / h, (-2 * Math.PI * (e.clientY - v.y)) / h, false);
      }
      if (d.phase === "rechteck") {
        const r = this.container.getBoundingClientRect();
        Object.assign(this.rechteck.style, {
          left: `${Math.min(e.clientX, d.x) - r.left}px`, top: `${Math.min(e.clientY, d.y) - r.top}px`,
          width: `${Math.abs(e.clientX - d.x)}px`, height: `${Math.abs(e.clientY - d.y)}px`,
        });
        this.rechteck.hidden = false;
        this.rechteck.classList.toggle("kreuzend", e.clientX < d.x);
      }
    });
    el.addEventListener("pointerup", (e) => {
      this.modAus(e);
      const d = this.druck;
      if (!d || e.pointerId !== d.zeiger) return;
      // Akkord: eine andere Taste kam los, die gedrückte ist noch unten
      if (d.knopf === 0 ? !(e.button === 0 || (e.buttons & 1) === 0) : e.button !== d.knopf) return;
      this.loslassen(e);
    });
    el.addEventListener("dblclick", (e) => this.onKlick?.(this.treffer(e), { umschalt: e.shiftKey, strg: e.ctrlKey || e.metaKey, doppelt: true }));
    el.addEventListener("pointerleave", () => this.zeigerVergessen());
    // Abgebrochene Geste (Touch/Stift, Systemdialog) oder verlorener Capture: Zug verwerfen, kein Klick, kein Rechteck.
    // Nach einem normalen Loslassen ist der Druck schon weg (lostpointercapture kommt danach).
    const abbruch = (e: PointerEvent) => {
      if (this.druck && e.pointerId === this.druck.zeiger) this.zeigerAbbruch();
    };
    el.addEventListener("pointercancel", abbruch);
    el.addEventListener("lostpointercapture", abbruch);
    window.addEventListener("blur", this.fensterWeg);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("keydown", this.modTaste);
    window.addEventListener("keyup", this.modTaste);
    el.addEventListener("pointerdown", (e) => {
      // Kamera-Zug mit der mittleren (bzw. in Plasticity der rechten) Taste. Was er tut, richtet sich bei jeder
      // Bewegung nach den gerade gehaltenen Zusatztasten – wie camera-controls, das seine Aktion auch je Bewegung neu
      // liest: wird er zum Schieben, kommt das Ziel auf die Tiefe unter dem Zeiger, zum Zoomen (Perspektive) zoomt die
      // Ansicht selbst auf den Punkt unter dem Zeiger (camera-controls hat dafür keine Aktion, kameraTasten)
      if ((e.button !== 1 && e.button !== 2) || this.beendet || !this.steuerung.enabled) return;
      if (e.button === 2 && !rechtsFuerKamera(mausPreset.peek())) return;
      this.kameraZug = { zeiger: e.pointerId, knopf: e.button, x: e.clientX, y: e.clientY, art: "keine", p: null };
      this.kameraZugArt(e);
      try {
        el.setPointerCapture(e.pointerId); // der Zug geht über den Rand der Leinwand weiter
      } catch {
        // Zeiger schon wieder weg (oder nachgebaut): ohne Einfangen
      }
    });
    el.addEventListener("pointermove", (e) => {
      const z = this.kameraZug;
      if (!z || e.pointerId !== z.zeiger) return;
      if ((e.buttons & (z.knopf === 1 ? 4 : 2)) === 0) {
        this.kameraZug = null; // Taste ohne pointerup losgelassen
        return;
      }
      this.kameraZugArt(e); // vor camera-controls (das hört am Dokument): Anker steht, bevor es schiebt
      const dy = z.y - e.clientY;
      z.x = e.clientX;
      z.y = e.clientY;
      if (z.art === "zoomen" && z.p && dy !== 0) this.zoomUm(z.p, Math.pow(0.95, -dy / 8), false);
    });
    const kameraZugEnde = (e: PointerEvent) => {
      if (this.kameraZug && e.pointerId === this.kameraZug.zeiger && (e.type !== "pointerup" || e.button === this.kameraZug.knopf)) this.kameraZug = null;
    };
    el.addEventListener("pointerup", kameraZugEnde);
    el.addEventListener("pointercancel", kameraZugEnde);
    el.addEventListener("lostpointercapture", kameraZugEnde);
    el.addEventListener("pointerdown", (e) => {
      // Klick in den Ansichtswürfel dreht die Ansicht
      if (e.button === 0 && this.imWuerfel(e)) (this.ansichtsWuerfel as unknown as { handleClick(e: PointerEvent): boolean }).handleClick(e);
    });
    // Rad vor camera-controls (Einfangphase am Container): nur Touchpad-Wischen im Maus-Preset „einfach“ dreht bzw. schiebt,
    // alles andere (Mausrad, Zange) geht unberührt weiter und zoomt wie bisher. Nur Ereignisse über der Leinwand selbst:
    // Listen, Karten und Panels im Container scrollen ihren Inhalt
    this.container.addEventListener("wheel", this.radVorab, { capture: true, passive: false });
  }

  private radVorab = (e: WheelEvent) => {
    if (this.beendet || !this.steuerung.enabled) return;
    const ueberLeinwand = e.target === this.renderer.domElement;
    const art = radEingriff(mausPreset.peek(), e, ueberLeinwand);
    if (!art) {
      // Zoomen: in der Perspektive selbst zum Punkt unter dem Zeiger; im Ortho zoomt camera-controls (camera.zoom zum Zeiger)
      if (!ueberLeinwand || this.orthoWert) return;
      e.preventDefault();
      e.stopPropagation();
      this.radZoom(e);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const h = this.renderer.domElement.clientHeight || 1;
    if (art === "drehen") void this.steuerung.rotate((-2 * Math.PI * e.deltaX) / h, (-2 * Math.PI * e.deltaY) / h, false);
    else {
      // Touchpad-Schieben: zu Beginn jeder Wischgeste das Ziel auf die Tiefe unter dem Zeiger (sonst kriecht es nah dran)
      if (e.timeStamp - this.letzterWisch > 250) this.zielAnkern(e);
      this.letzterWisch = e.timeStamp;
      const mmJePixel = this.sichtHoehe() / h;
      void this.steuerung.truck(e.deltaX * mmJePixel, e.deltaY * mmJePixel, false);
    }
  };

  // Tasten aus einem Zeigerereignis übernehmen (die echte Lage, falls ein keyup am Fenster vorbeiging)
  private modAus(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) {
    if (this.umschalt !== e.shiftKey) {
      this.umschalt = e.shiftKey;
      this.mausBelegen();
    }
    this.strg = e.ctrlKey || e.metaKey;
    this.alt = e.altKey;
  }
  private modJetzt(): ZeigerMod {
    return { umschalt: this.umschalt, strg: this.strg, alt: this.alt };
  }

  // Ende eines Drucks: Zug → onZugEnde mit dem Treffer AUS DEM LOSLASSEN (synchron, nicht aus dem letzten Bild);
  // Rechteck → Auswahl; Griff ohne Zug → Zahleneingabe (nie ein Klick); sonst Klick bzw. Rechtsklick
  private loslassen(e: PointerEvent) {
    const d = this.druck;
    if (!d) return;
    this.druck = null;
    const mod = { umschalt: e.shiftKey, strg: e.ctrlKey || e.metaKey };
    switch (d.phase) {
      case "zug":
        this.zugAnzeigeEnde();
        this.onZugEnde?.(this.treffer(e), this.modJetzt());
        break;
      case "rechteck":
        this.rechteck.hidden = true;
        this.onRechteck?.({ x: d.x, y: d.y }, { x: e.clientX, y: e.clientY }, mod);
        break;
      case "kamera":
      case "verbraucht":
        break;
      default:
        if (d.knopf === 2) {
          if (d.phase === "offen") this.onKontext?.(this.treffer(e), e.clientX, e.clientY);
        } else if (d.griff) {
          if (d.phase === "offen") this.onGriffKlick?.(d.griff);
        } else this.onKlick?.(this.treffer(e), { ...mod, doppelt: false });
    }
    this.hoverNeu();
  }

  // Zeiger-Geste abgebrochen (pointercancel, Capture verloren, Fenster ohne Fokus): Zug verwerfen, nichts nachholen
  private zeigerAbbruch() {
    const d = this.druck;
    this.druck = null;
    this.rechteck.hidden = true;
    if (d?.phase === "zug") {
      this.zugAnzeigeEnde();
      this.onZugAbbruch?.();
    }
  }

  private zugAnzeigeEnde() {
    this.griffeHervorheben(null, null);
    this.renderer.domElement.style.cursor = "";
  }

  // Der Zug-Befehl ist zu Ende (Esc, Fehler, ein anderer Befehl): der Rest des Drucks wird verschluckt
  zugBeenden() {
    const d = this.druck;
    if (d?.phase !== "zug") return;
    d.phase = "verbraucht";
    this.zugAnzeigeEnde();
    this.hoverNeu();
  }

  // Maustaste gedrückt während eines Zugs (Tastatur: Strg+Z/Y sperren)
  get zugGedrueckt() {
    return this.druck?.phase === "zug";
  }

  // Achsen-Kugeln unten rechts zeigen (Vorgabe). Aus, wenn die Oberfläche einen eigenen Würfel darüberlegt
  // (Anordnung „Geführt“): dann zeichnet die Ansicht sie nicht, und ein Druck in die Ecke ist ein normaler Druck.
  // Bilder (bildAufnehmen, Prüfbilder) zeichnen sie weiter.
  private wuerfelAn = true;
  get wuerfelZeigen(): boolean {
    return this.wuerfelAn;
  }
  set wuerfelZeigen(an: boolean) {
    this.wuerfelAn = an;
  }

  private imWuerfel(e: { clientX: number; clientY: number }) {
    if (!this.wuerfelAn) return false;
    const g = this.wuerfelBereich();
    return e.clientX >= g.x && e.clientY >= g.y;
  }

  // Treffer für Rechteck-Auswahl: Objekte, deren Bildschirm-Hülle ganz (links→rechts) oder teilweise
  // (rechts→links, „kreuzend“) im Rechteck liegt
  imRechteck(a: { x: number; y: number }, b: { x: number; y: number }): string[] {
    const r = this.renderer.domElement.getBoundingClientRect();
    const x0 = Math.min(a.x, b.x) - r.left, x1 = Math.max(a.x, b.x) - r.left, y0 = Math.min(a.y, b.y) - r.top, y1 = Math.max(a.y, b.y) - r.top;
    const kreuzend = b.x < a.x;
    const aus: string[] = [];
    for (const [id, d] of this.objekte) {
      if (!d.gruppe.visible) continue;
      const box = new THREE.Box3().setFromObject(d.gruppe);
      const ecken = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(this.kamera));
      const xs = ecken.map((v) => ((v.x + 1) / 2) * r.width), ys = ecken.map((v) => ((1 - v.y) / 2) * r.height);
      const [bx0, bx1, by0, by1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const ganz = bx0 >= x0 && bx1 <= x1 && by0 >= y0 && by1 <= y1;
      const teil = bx1 >= x0 && bx0 <= x1 && by1 >= y0 && by0 <= y1;
      if (ganz || (kreuzend && teil)) aus.push(id);
    }
    return aus;
  }

  private wuerfelBereich() {
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.right - 128, y: r.bottom - 128 };
  }

  // ── Greifen und Verschieben ────────────────────────────────────────────
  private strahl(e: { clientX: number; clientY: number }) {
    this.raycaster.setFromCamera(this.ndc(e), this.kamera);
    return this.raycaster;
  }

  // Das Gizmo geht vor (seine Griffe liegen im Bild oft über der Oberseite); dann Wandpfeil und Kantengriff
  // – beide vor dem Körper. Steht der Wandpfeil koaxial über dem Z-Pfeil, greift man ihn an seinem oberen Teil.
  private gizmoTreffer(e: { clientX: number; clientY: number }): GriffArt | DirektArt | null {
    if (this.befehlAktiv) return null;
    const g = this.gizmoModus() && this.ziehbar.length > 0 ? this.gizmo.treffer(this.strahl(e)) : null;
    return g ?? this.direkt.treffer(this.strahl(e));
  }

  private griffeHervorheben(hover: GriffArt | DirektArt | null, aktiv: GriffArt | DirektArt | null) {
    this.gizmo.hervorheben(istDirekt(hover) ? null : hover, istDirekt(aktiv) ? null : aktiv);
    this.direkt.hervorheben(istDirekt(hover) ? hover : null, istDirekt(aktiv) ? aktiv : null);
  }

  // Wandpfeil bzw. Kantengriff setzen (die Bindung entscheidet, wo) – null blendet aus
  direktSetzen(art: DirektArt, ziel: DirektZiel | null) {
    this.direkt.setzen(art, ziel);
    this.direkt.groesseAnpassen(this.kamera, this.orthoWert ? this.sichtHoehe() / 2 : undefined, this.schnittHoehe);
  }
  direktZiel(art: DirektArt): DirektZiel | null {
    return this.direkt.zielVon(art);
  }

  // Das Gizmo gehört zum Körper- und Kurven-Modus – im Flächen-/Kanten-Modus wird nie gezogen
  private gizmoModus() {
    return this.modus === "koerper" || this.modus === "kurve";
  }

  // Bezugspunkt der Auswahl: Mitte der Unterseite des gemeinsamen Hüllquaders
  private auswahlBezug(ids: string[]): THREE.Vector3 | null {
    const box = new THREE.Box3();
    for (const id of ids) {
      const d = this.objekte.get(id);
      if (d?.gruppe.visible) box.union(new THREE.Box3().setFromObject(d.gruppe));
    }
    if (box.isEmpty()) return null;
    const m = box.getCenter(new THREE.Vector3());
    m.z = box.min.z;
    return m;
  }

  // Gizmo: sichtbar ohne Befehl und während transform.* (dann an der Vorschau, nicht greifbar), an der Mitte der
  // Unterseite der angezeigten Objekte
  private gizmoAktualisieren() {
    const sichtbar = (!this.befehlAktiv || this.transformAktiv) && this.gizmoModus();
    const bezug = sichtbar ? this.auswahlBezug(this.ziehbar.filter((id) => this.objekte.has(id))) : null;
    this.gizmo.zeigen(bezug && !oberhalb(this.schnittHoehe, bezug.z) ? bezug : null); // über dem Schnitt: kein Gizmo
    this.gizmo.groesseAnpassen(this.kamera, this.orthoWert ? this.sichtHoehe() / 2 : undefined);
    this.direkt.groesseAnpassen(this.kamera, this.orthoWert ? this.sichtHoehe() / 2 : undefined, this.schnittHoehe);
  }

  // Weltpunkte der Gizmo-Griffe (für Tests/Fernsteuerung); null, wenn das Gizmo nicht sichtbar ist. Ringe: Mitte der
  // vorderen Hälfte, Würfel: seine Mitte
  gizmoPunkte(): Record<GriffArt, Vec3> | null {
    if (!this.gizmo.gruppe.visible) return null;
    const arten: GriffArt[] = ["x", "y", "z", "xy", "xz", "yz", "rx", "ry", "rz", "skal"];
    return Object.fromEntries(arten.map((a) => [a, v3(this.gizmo.griffPunkt(a))])) as Record<GriffArt, Vec3>;
  }

  // Mitte der Hülle der angezeigten Objekte (Drehpunkt der Drehringe); null ohne gezeichnete
  auswahlMitte(ids: readonly string[]): Vec3 | null {
    const box = new THREE.Box3();
    for (const id of ids) {
      const d = this.objekte.get(id);
      if (d?.gruppe.visible) box.union(new THREE.Box3().setFromObject(d.gruppe));
    }
    return box.isEmpty() ? null : v3(box.getCenter(new THREE.Vector3()));
  }

  // Tiefster Punkt (Welt-z) der gezeichneten Objekte, wenn sie zusätzlich um m bewegt würden – aus den Punkten ihres
  // Anzeige-Netzes bzw. ihrer Polylinien, auf die Anzeige-Toleranz genau (Drehen um X/Y hält die Auswahl damit schon in
  // der Vorschau auf dem Boden; das Ergebnis rechnet der Kern exakt). null ohne gezeichnete.
  minZ(ids: readonly string[], m: Matrix4): number | null {
    let z = Infinity;
    for (const id of ids) {
      const d = this.objekte.get(id);
      if (!d || (d.art !== "koerper" && d.art !== "kurve")) continue;
      const s = this.szeneLagen.get(id) ?? EINS;
      // z-Zeile von m · s (spaltenweise wie three.js)
      const [a, b, c, e] = [0, 1, 2, 3].map((j) => m[2] * s[4 * j] + m[6] * s[4 * j + 1] + m[10] * s[4 * j + 2] + m[14] * s[4 * j + 3]);
      for (const p of d.art === "koerper" ? [d.netz.positionen] : d.polylinien)
        for (let i = 0; i + 2 < p.length; i += 3) {
          const w = a * p[i] + b * p[i + 1] + c * p[i + 2] + e;
          if (w < z) z = w;
        }
    }
    return Number.isFinite(z) ? z : null;
  }

  // ── Zeichnen ───────────────────────────────────────────────────────────
  // Cursor über einem Treffer: grab über Griff und greifbarem Körper, not-allowed über einem
  // gesperrten; grabbing setzt der Zug selbst. Während eines Befehls bleibt er normal (Klicks sind dort Punkte).
  private cursorFuer(t: Treffer, griff: GriffArt | DirektArt | null): string {
    if (griff) return "grab";
    if (this.befehlAktiv || this.modus !== "koerper" || t.art !== "koerper" || !t.objekt) return "";
    return this.gesperrt.has(t.objekt) ? "not-allowed" : "grab";
  }

  private bild() {
    if (this.beendet) return;
    const start = performance.now();
    this.bildRahmen = null; // Lage der Leinwand neu lesen (Panels, Fenster)
    const dt = this.uhr.update().getDelta();
    this.kameraBewegt = this.steuerung.update(dt);
    // Rad, Kamerafahrt: unter der stehenden Maus liegt etwas anderes – beim Ziehen (und G) gilt der Punkt auf der
    // Zugebene unter der stehenden Maus neu („Ein Kamerazoom rechnet mit dem letzten Zeiger neu“)
    if (this.kameraBewegt) {
      if (this.bewegungLaeuft()) this.neuAuswerten();
      else this.hoverNeu();
    }
    this.gizmoAktualisieren();
    this.ebenenNamenSetzen();
    this.bodenNachfuehren();
    // Zeiger je Bild gebündelt: im Zug nur der Punkt auf der Zugebene an die Bindung (gemessen), sonst Hover,
    // Cursor und Punkt; während eines anderen Drucks (Rechteck, Klick) bleibt die Bewegung liegen bis zum Loslassen
    if (this.letzteBewegung && this.druck?.phase === "zug") {
      const e = this.letzteBewegung;
      this.letzteBewegung = null;
      const t0 = performance.now();
      this.onZeigen?.(this.treffer(e));
      this.zugGemessen(performance.now() - t0);
    } else if (this.letzteBewegung && !this.druck) {
      const e = this.letzteBewegung;
      this.letzteBewegung = null;
      const bewegung = this.zugEbene !== null; // G, Zug nach dem Loslassen: Hover steht still
      const griff = bewegung ? null : this.gizmoTreffer(e);
      this.griffeHervorheben(griff, null);
      this.zeigerAufDirekt = istDirekt(griff) ? griff : null;
      const t = this.treffer(e);
      this.hoverSetzen(griff || bewegung ? {} : hoverZiel(this.modus, t));
      this.renderer.domElement.style.cursor = bewegung ? "move" : this.cursorFuer(t, griff);
      this.onZeigen?.(t);
    }
    this.schnittAktualisieren();
    this.kleineAusblenden();
    const r = this.renderer;
    r.info.reset();
    r.clear();
    // Reihenfolge: Szene → Umriss (über dem fertigen Bild) → Gizmo obenauf → Ansichtswürfel
    const ziele = this.umrissZiele();
    const gizmo = (ziele.hover.length > 0 || ziele.auswahl.length > 0) && this.gizmo.gruppe.visible;
    if (gizmo) this.gizmo.gruppe.visible = false;
    r.render(this.szene, this.kamera);
    this.friedhofLeeren(); // freigegebene gemeinsame Netze: jetzt erfasst, also wirklich frei
    this.umriss.zeichnen(r, this.szene, this.kamera, ziele); // ohne Ziele: nichts (nur der Stand)
    if (gizmo) {
      this.gizmo.gruppe.visible = true;
      r.render(this.gizmo.gruppe, this.kamera);
    }
    // Direkte Griffe immer obenauf – auch über Umriss und Gizmo
    if (this.direkt.sichtbar) r.render(this.direkt.gruppe, this.kamera);
    if (this.ansichtsWuerfel.animating) this.ansichtsWuerfel.update(dt);
    if (this.wuerfelAn) this.ansichtsWuerfel.render(r);
    bildGezeichnet(start, performance.now(), r.info.render);
    this.bildNr++;
  }

  // Größen-Culling (1.1, Baugruppen): Körper, deren Hüllkugel im Bild kleiner ist als KLEIN_OHNE_NETZ_PX bzw.
  // KLEIN_OHNE_KANTEN_PX (Radius), zeichnen kein Netz bzw. keine Kanten – bei einem Druckkopf mit Tausenden SMD-Teilen
  // sind das die meisten. Überfahrene bleiben immer ganz, gewählte behalten ihre (farbigen) Kanten, solange höchstens
  // KLEIN_AUSWAHL gewählt sind – nach einem Import ist die ganze Baugruppe gewählt, dann gilt das Culling auch für sie.
  // Treffer (Strahl) sehen alle. an = false: alles zeigen (Bilder für Vorschau und Fern, die eigene Kamera haben).
  private kleinStand = { ohneNetz: 0, ohneKanten: 0, grob: 0 };
  // Grobe Stufe eines Körpers: einmal je Netz gerechnet (GeteiltesNetz), je Körper ein Mesh mit seinem Material und
  // Farbpuffer über demselben Index – nie getroffen (Strahl und Umriss nehmen das feine Netz)
  private grobVon(d: KoerperDarstellung): THREE.Mesh | null {
    if (d.grob !== undefined) return d.grob;
    const x = d.geteilt;
    if (x.grobIndex === undefined) {
      const ix = grobIndizes(d.netz.positionen, d.netz.indizes);
      x.grobIndex = ix.length >= 3 && ix.length < d.netz.indizes.length / 2 ? new THREE.BufferAttribute(ix, 1) : null;
    }
    if (!x.grobIndex) return (d.grob = null);
    const g = new THREE.BufferGeometry();
    for (const n of ["position", "normal", "color"] as const) g.setAttribute(n, d.mesh.geometry.getAttribute(n));
    g.setIndex(x.grobIndex);
    g.boundingSphere = d.mesh.geometry.boundingSphere;
    g.userData.geteilt = true;
    const m = new THREE.Mesh(g, d.mesh.material);
    m.raycast = () => {};
    m.visible = false;
    d.gruppe.add(m);
    return (d.grob = m);
  }
  private kleinMitte = new THREE.Vector3();
  private kleineAusblenden(an = true) {
    let ohneNetz = 0, ohneKanten = 0, grob = 0;
    const k = this.kamera;
    const h = this.container.clientHeight || 1;
    // px je mm: perspektivisch h / (2 · Abstand · tan(fov/2)), orthografisch h · zoom / (oben − unten)
    const persp = k instanceof THREE.PerspectiveCamera ? h / (2 * Math.tan((k.fov * Math.PI) / 360)) : 0;
    const ortho = k instanceof THREE.OrthographicCamera ? (h * k.zoom) / Math.max(1e-9, k.top - k.bottom) : 0;
    const wenigeGewaehlt = this.hervorhebung.objekte.size <= KLEIN_AUSWAHL;
    for (const [id, d] of this.objekte) {
      if (d.art !== "koerper") continue;
      let netz = true, kanten = d.kantenDa, klein = false;
      const kugel = d.mesh.geometry.boundingSphere;
      if (an && kugel && this.hover.objekt !== id && !this.hoverGanz.has(id)) {
        const m = d.gruppe.matrix; // die Objektgruppe selbst liegt im Ursprung
        const r = kugel.radius * m.getMaxScaleOnAxis();
        const px = ortho ? r * ortho : (r * persp) / Math.max(1e-6, this.kleinMitte.copy(kugel.center).applyMatrix4(m).distanceTo(k.position));
        const gewaehlt = wenigeGewaehlt && this.hervorhebung.objekte.has(id);
        if (px < KLEIN_OHNE_NETZ_PX && !gewaehlt) netz = false;
        if (px < KLEIN_OHNE_KANTEN_PX && !gewaehlt) kanten = false;
        klein = px < GROB_PX && !gewaehlt && !d.huelle;
      }
      if (!netz) ohneNetz++;
      if (d.kantenDa && !(kanten && netz)) ohneKanten++;
      // Grobe Stufe statt des feinen Netzes (nur Anzeige – Treffer und Umriss nehmen das feine)
      const g = netz && klein && d.grob !== null && d.netz.indizes.length >= 3 * GROB_AB ? this.grobVon(d) : null;
      if (g) grob++;
      d.mesh.visible = netz && !g;
      if (d.grob) d.grob.visible = !!g;
      d.kanten.visible = kanten && netz;
    }
    this.kleinStand = { ohneNetz, ohneKanten, grob };
  }

  private groesse() {
    const { clientWidth: b, clientHeight: h } = this.container;
    if (!b || !h) return;
    this.renderer.setSize(b, h, false);
    this.kameraP.aspect = b / h;
    this.kameraP.updateProjectionMatrix();
    this.orthoFrustum();
    for (const m of this.linienMaterialien) m.resolution.set(b, h);
    this.linealGroesse = "";
  }

  // ── Schnitt ───────────────────────────────────────────────────
  // Höhe der Schnittebene (null = kein Schnitt). Wirkt im nächsten Bild; Treffer und Griffe richten sich danach.
  schnittSetzen(z: number | null) {
    this.schnittZ = z !== null && Number.isFinite(z) ? z : null;
    this.hoverNeu(); // was unter der stehenden Maus liegt, ändert sich
  }
  get schnittHoehe(): number | null {
    return this.schnittPausiert ? null : this.schnittZ;
  }

  // Höhenbereich der sichtbaren Körper und Netze (Welt, wie angezeigt); null ohne gezeichnete
  zBereich(): SchnittBereich | null {
    const huellen: { min: [number, number, number]; max: [number, number, number] }[] = [];
    const v = new THREE.Vector3();
    for (const [id, d] of this.objekte) {
      if (d.art !== "koerper" || !d.gruppe.visible || this.ausgeblendet === id) continue;
      const geo = d.mesh.geometry;
      geo.boundingBox ?? geo.computeBoundingBox();
      const b = geo.boundingBox!;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < 8; i++) {
        const z = v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(d.gruppe.matrix).z;
        lo = Math.min(lo, z);
        hi = Math.max(hi, z);
      }
      huellen.push({ min: [0, 0, lo], max: [0, 0, hi] });
    }
    return bereichAusHuellen(huellen);
  }

  // Je Bild vor dem Zeichnen: Clipping-Ebene an die Materialien des Modells, Durchgänge und Deckel nachführen; Bereich
  // melden. Bilder (bildAufnehmen) zeigen nie einen Schnitt.
  private schnittAktualisieren() {
    const b = this.zBereich();
    if (!gleicherBereich(b, this.bereichZuletzt)) {
      this.bereichZuletzt = b;
      this.onZBereich?.(b);
    }
    const z = this.schnittHoehe;
    if (z === null && !this.schnittWar) return;
    const quellen: { id: string; gruppe: THREE.Group; mesh: THREE.Mesh; netzkoerper: boolean }[] = [];
    if (z !== null) for (const [id, d] of this.objekte) if (d.art === "koerper") quellen.push({ id, gruppe: d.gruppe, mesh: d.mesh, netzkoerper: !!d.netzkoerper });
    const an = this.kappe.aktualisieren(z, quellen);
    for (const d of this.objekte.values()) if (d.art !== "ebene") this.kappe.materialienSetzen(d.gruppe, an);
    for (const g of [this.vorschau, this.vorschauListeGruppe, this.hoverKante, this.auswahlKanten]) this.kappe.materialienSetzen(g, an);
    this.umriss.ebeneSetzen(an ? this.kappe.ebene : null);
    this.schnittWar = an;
  }

  // ── Boden: Raster, Lineal, Stufe ──────────────────────────────
  // Je Bild: Raster ans Ziel (CPU nur ein paar Uniforms). Das Lineal rechnet nur, wenn sich Kamera oder Größe geändert
  // haben, und meldet nur einen neuen Stand.
  private linealGroesse = "";
  get rasterZeigen(): boolean {
    return this.rasterLinien;
  }
  set rasterZeigen(an: boolean) {
    this.rasterLinien = an;
  }
  // Nah-/Fernebene wachsen mit dem Abstand (raster.ts sichtTiefe) – die feste Fernebene von 20 m schnitt das Raster ab
  private tiefeNachfuehren(abstand: number) {
    const t = sichtTiefe(abstand);
    const p = this.kameraP;
    if (p.near !== t.nah || p.far !== t.fern) {
      p.near = t.nah;
      p.far = t.fern;
      p.updateProjectionMatrix();
    }
    const fernO = Math.max(40000, ORTHO_ABSTAND + t.fern);
    if (this.kameraO.far !== fernO) {
      this.kameraO.far = fernO;
      this.kameraO.updateProjectionMatrix();
    }
  }
  private bodenNachfuehren() {
    const ziel = this.steuerung.getTarget(new THREE.Vector3(), true);
    const k = this.kamera;
    k.updateMatrixWorld();
    const abstand = this.orthoWert ? perspektivAbstand(this.sichtHoehe(), this.kameraP.fov) : k.position.distanceTo(ziel);
    this.tiefeNachfuehren(abstand);
    rasterNachfuehren(this.raster, { ziel, abstand, vonUnten: k.position.z < 0, rasterAn: this.rasterLinien });
    const { clientWidth: b, clientHeight: h } = this.container;
    if (!b || !h) return;
    const schluessel = `${b}|${h}|${k.matrixWorld.elements.join(",")}|${this.orthoWert ? this.kameraO.zoom : 0}`;
    if (schluessel === this.linealGroesse) return;
    this.linealGroesse = schluessel;
    this.onKamera?.();
    const pxJeMm = h / Math.max(this.sichtHoehe(), 1e-9);
    const stufe = rasterStufe(pxJeMm).schritt;
    if (stufe !== this.rasterSchrittZuletzt) {
      this.rasterSchrittZuletzt = stufe;
      this.onRasterSchritt?.(stufe);
    }
    if (!this.onLineal) return;
    const neu = this.linealBerechnen(b, h);
    if (!gleicherStand(neu, this.linealZuletzt)) {
      this.linealZuletzt = neu;
      this.onLineal(neu);
    }
  }
  // Lineal für die aktuelle Kamera (Bildkoordinaten relativ zur Leinwand)
  linealBerechnen(b = this.container.clientWidth, h = this.container.clientHeight): LinealStand | null {
    const k = this.kamera;
    k.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    const v = new THREE.Vector3();
    const blick = k.getWorldDirection(new THREE.Vector3());
    return linealStand({
      breite: b,
      hoehe: h,
      blick: v3(blick),
      ziel: v3(this.steuerung.getTarget(new THREE.Vector3(), true)),
      strahl: (x, y) => {
        ray.setFromCamera(new THREE.Vector2((x / b) * 2 - 1, -(y / h) * 2 + 1), k);
        return { ursprung: v3(ray.ray.origin), richtung: v3(ray.ray.direction) };
      },
      bild: (p) => {
        v.set(p[0], p[1], p[2]).project(k);
        if (v.z > 1 || v.z < -1) return null;
        return { x: ((v.x + 1) / 2) * b, y: ((1 - v.y) / 2) * h };
      },
    });
  }

  private entsorgen(o: THREE.Object3D) {
    o.traverse((x) => {
      const m = x as THREE.Mesh;
      const geo = m.geometry as (THREE.BufferGeometry & { boundsTree?: unknown }) | undefined;
      if (geo?.userData.geteilt) {
        // 1.1: gemeinsame Puffer gehören dem GeteiltesNetz (geteiltesFreigeben): Kantenlinien bleiben ganz, vom Körper-
        // Netz geht nur der eigene Farbpuffer (und bei livePuffer die eigenen dynamischen Punkt-/Normalenpuffer)
        if (!(geo instanceof LineSegmentsGeometry)) {
          geo.boundsTree = undefined;
          if (!geo.userData.livePuffer) {
            geo.deleteAttribute("position");
            geo.deleteAttribute("normal");
          }
          geo.setIndex(null); // auch der grobe Index gehört dem GeteiltesNetz
          geo.dispose(); // der eigene Farbpuffer (und ggf. die dynamischen Live-Puffer)
        }
      } else {
        if (geo?.boundsTree) geo.disposeBoundsTree();
        geo?.dispose();
      }
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      for (const x2 of Array.isArray(mat) ? mat : mat ? [mat] : []) {
        x2.dispose();
        const i = this.linienMaterialien.indexOf(x2 as LineMaterial);
        if (i >= 0) this.linienMaterialien.splice(i, 1);
      }
    });
  }

  freiformOverlaySetzen(daten: FreiformOverlayDaten | null) {
    this.freiformOverlay.aktualisieren(daten, this.farben);
  }

  // 1.7: 60-FPS-Live-Aktualisierung eines Netzes während Pinsel-/Gitter-Zug ohne Szenen-Neubau oder Shared-Puffer-Mutation
  netzLiveAktualisieren(id: string, positionen: Float32Array, normalen: Float32Array) {
    const d = this.objekte.get(id);
    if (d?.art !== "koerper") return;
    const g = d.mesh.geometry;
    const bisherPos = g.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!bisherPos || bisherPos.array.length !== positionen.length) return;

    if (!g.userData.livePuffer) {
      const dynPos = new THREE.BufferAttribute(new Float32Array(positionen), 3);
      dynPos.setUsage(THREE.DynamicDrawUsage);
      const dynNorm = new THREE.BufferAttribute(new Float32Array(normalen), 3);
      dynNorm.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute("position", dynPos);
      g.setAttribute("normal", dynNorm);
      // Hüllkugel großzügig erweitern, damit herausgezogene Hörner/Zacken während des Zugs nie weggeclippt werden
      if (g.boundingSphere) {
        const k = g.boundingSphere.clone();
        k.radius = Math.max(k.radius * 2.5, k.radius + 250);
        g.boundingSphere = k;
      }
      g.userData.livePuffer = true;
      d.kanten.visible = false;
      return;
    }

    const posAttr = g.getAttribute("position") as THREE.BufferAttribute;
    const normAttr = g.getAttribute("normal") as THREE.BufferAttribute;
    (posAttr.array as Float32Array).set(positionen);
    (normAttr.array as Float32Array).set(normalen);
    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
  }

  // Stellt nach Abbruch eines Live-Zugs die geteilten Puffer sauber und GPU-leckfrei wieder her
  netzLiveZuruecksetzen(id: string) {
    const d = this.objekte.get(id);
    if (d?.art !== "koerper") return;
    const g = d.mesh.geometry;
    if (!g.userData.livePuffer) return;
    const altPos = g.getAttribute("position");
    const altNorm = g.getAttribute("normal");
    if (altPos || altNorm) {
      this.friedhofDazu(
        { ...(altPos && { position: altPos }), ...(altNorm && { normal: altNorm }) },
        null,
        g.boundingSphere,
      );
    }
    g.setAttribute("position", d.geteilt.traeger.getAttribute("position"));
    g.setAttribute("normal", d.geteilt.traeger.getAttribute("normal"));
    g.boundingSphere = d.geteilt.traeger.boundingSphere;
    g.userData.livePuffer = false;
    d.kanten.visible = d.kantenDa;
  }

  beenden() {
    this.beendet = true;
    this.renderer.setAnimationLoop(null);
    this.umriss.entsorgen();
    this.kappe.entsorgen();
    this.freiformOverlay.entsorgen();
    window.removeEventListener("keydown", this.modTaste);
    window.removeEventListener("keyup", this.modTaste);
    window.removeEventListener("blur", this.fensterWeg);
    this.container.removeEventListener("wheel", this.radVorab, { capture: true });
    this.vorschauEintraege = []; // ihre Gruppen entsorgt entsorgen(this.szene)
    this.gizmo.entsorgen();
    this.direkt.entsorgen();
    this.groessenWaechter.disconnect();
    this.steuerung.dispose();
    this.entsorgen(this.szene);
    this.szene.environment?.dispose();
    this.ansichtsWuerfel.dispose();
    this.objekte.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.rechteck.remove();
  }
}
