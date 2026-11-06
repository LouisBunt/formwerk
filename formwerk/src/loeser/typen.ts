/** Skizzen in mm; Winkel und Winkeltoleranzen in Radiant. Alle Bezüge sind stabile String-Ids. */
export type Id = string
export type Position = { x: number; y: number }
export type Punkt = Position & { id: Id; fest?: boolean }

type ElementBasis = {
  id: Id
  konstruktion?: boolean
  umgekehrt?: boolean
  mittellinie?: boolean
  fest?: boolean
  unendlich?: boolean
}
export type Linie = ElementBasis & { typ: 'linie'; a: Id; b: Id }
export type Kreis = ElementBasis & { typ: 'kreis'; mittelpunkt: Id; radius: number }
/** Gegen den Uhrzeigersinn von a nach b; umgekehrt bewahrt die Zeichenrichtung. */
export type Bogen = ElementBasis & { typ: 'bogen'; mittelpunkt: Id; a: Id; b: Id }
export type Ellipse = ElementBasis & { typ: 'ellipse'; mittelpunkt: Id; hauptachse: Id; radius: number }
export type Spline = ElementBasis & {
  typ: 'spline'; punkte: Id[]; kontrollpunkte?: boolean; grad?: number; periodisch?: boolean
}
export type Kegelschnitt = ElementBasis & { typ: 'kegelschnitt'; a: Id; b: Id; scheitel: Id; rho: number }
export type Element = Linie | Kreis | Bogen | Ellipse | Spline | Kegelschnitt

type BedingungsBasis = { id: Id; param?: string; driven?: boolean; text?: Position }
type ZweiPunkte = { p: Id; q: Id }
type ZweiKurven = { a: Id; b: Id }
type PunktLinie = { p: Id; l: Id }
type PunktKurve = { p: Id; c: Id }
/** Native Feldkürzel p/q = Punkt, l/c/a/b = Kurve; value wird als wert geschrieben. */
export type GeometrischeBedingung = BedingungsBasis & (
  | ({ typ: 'deckungsgleich' | 'punkte_waagrecht' | 'punkte_senkrecht' } & ZweiPunkte)
  | ({ typ: 'punkt_auf_kurve' } & PunktKurve)
  | { typ: 'waagrecht' | 'senkrecht'; l: Id }
  | ({ typ: 'parallel' | 'rechtwinklig' | 'kollinear' | 'tangential' | 'gleich' | 'konzentrisch' | 'glatt' | 'musterradius' } & ZweiKurven)
  | ({ typ: 'mittelpunkt' } & PunktLinie)
  | ({ typ: 'symmetrisch'; l: Id } & ZweiPunkte)
  | { typ: 'fest'; p: Id }
  | ({ typ: 'musterpunkt'; center?: Id | null; angle: number; offset: Position;
      directions?: [([Id, Position] | null), ([Id, Position] | null)] } & ZweiPunkte)
)
export type Mass = BedingungsBasis & { wert: number } & (
  | ({ typ: 'abstand' | 'abstand_x' | 'abstand_y' } & ZweiPunkte)
  | ({ typ: 'punkt_linie_abstand' | 'linearer_durchmesser' } & PunktLinie)
  | ({ typ: 'linie_kreis_abstand'; l: Id; c: Id; inside?: boolean })
  | ({ typ: 'punkt_kreis_abstand'; inside?: boolean } & PunktKurve)
  | ({ typ: 'kreis_kreis_abstand'; circles?: 'apart' | 'crossing' | 'nested' } & ZweiKurven)
  | { typ: 'laenge' | 'linienwinkel'; l: Id }
  | { typ: 'radius' | 'durchmesser' | 'bogenwinkel' | 'bogenlaenge'; c: Id }
  | ({ typ: 'langlochlaenge' } & ZweiKurven)
  | ({ typ: 'winkel'; flip?: boolean } & ZweiKurven)
  | { typ: 'versatzabstand'; output: Id; reverse?: boolean }
)
export type Bedingung = GeometrischeBedingung | Mass
export type Modell = {
  punkte: Punkt[]; elemente: Element[]; bedingungen: Bedingung[]
  /** Vom Solver erzeugter assoziativer Versatzzustand; bei Folgeoperationen mitgeben. */
  _zustand?: { offsets?: unknown[]; freeform_offsets?: unknown[] }
}
export type Status = 'unterbestimmt' | 'vollbestimmt' | 'ueberbestimmt' | 'fehler'
export type Elementstatus = {
  id: Id; status: Status
  /** Upstream liefert pro Element nur frei/fest, daher null bei unterbestimmten Elementen. */
  freiheitsgrade: number | null
}
export type Fehler = { code: string; meldung: string; ids: Id[] }
export type Ergebnis = {
  ok: boolean; modell: Modell; status: Status; freiheitsgrade: number
  elemente: Elementstatus[]; widerspruechlich: Id[]; ueberzaehlig: Id[]; fehler?: Fehler | null
  diagnose?: { iterationen: number; maxRest: number; zuGross: number | null }
}

/** Profilgeometrie folgt unverändert dem SolidCraft-Format, Koordinaten bleiben in mm. */
export type Profilposition = [number, number]
export type Profilsegment =
  | { type: 'line'; a: Profilposition; b: Profilposition }
  | { type: 'arc'; center: Profilposition; radius: number; start: number; sweep: number }
  | { type: 'cubic'; p0: Profilposition; p1: Profilposition; p2: Profilposition; p3: Profilposition }
  | { type: 'conic'; a: Profilposition; apex: Profilposition; b: Profilposition; w: number }
  | { type: 'bezier'; n: number; p: Profilposition[] }
export type Profilschleife = { segs: Profilsegment[] }
export type Profil = {
  region: { outer: Profilschleife; holes: Profilschleife[] }
  outer_curves: Id[]; hole_curves: Id[][]; area: number; centroid: Profilposition
}
export type Profilergebnis = { ok: boolean; profile: Profil[]; fehler?: Fehler | null }
export type Eckoptionen = { radius: number; fase?: never } | { fase: number; radius?: never }
export type Erkennungstoleranz = {
  /** Maximale Punktentfernung in mm (Standard 0,1). */
  abstand?: number
  /** Maximaler Winkel in Radiant (Standard 2°). */
  winkel?: number
}
export type Vorschlag = { bedingung: Bedingung; abweichung: number }
