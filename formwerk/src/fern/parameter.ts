// Weltparameter prüfen und in den vorhandenen Befehlsablauf übersetzen. Kein zweiter Geometriepfad.
import { z } from "zod";
import { matrixAnwenden, weltHuelle, transformIds } from "../werkzeuge/transform.ts";
import { drehung, skalierung, verschiebung, einheit, kreuz, punkt as skalar } from "../werkzeuge/mathe.ts";
import { alleBefehle, befehl } from "../befehle/register.ts";
import { infoVon } from "../app/infos.ts";
import { zustand } from "../app/zustand.ts";
import { anwenden, minus } from "../werkzeuge/mathe.ts";
import { BEDINGUNG_TASTEN } from "../skizze/bedingungen.ts";
import { objektId, teileAufloesen } from "./methoden-szene.ts";
import { TeilBezug, Vec3, type Params, type SkriptAntwort } from "./protokoll.ts";
import { FernFehler, type FernKontext } from "./verteiler.ts";
const positiv = z.number().positive().max(10000);
const vektor = Vec3.refine((v) => Math.hypot(...v) > 1e-9, "Richtung darf nicht null sein");
const radial = { mitte: Vec3, radius: positiv.optional(), durchmesser: positiv.optional() };
const radiusPruefen = (p: {radius?: number; durchmesser?: number}) => (p.radius === undefined) !== (p.durchmesser === undefined);
const ortBezug = z.record(z.string(), z.unknown()).superRefine((p, ctx) => {
  const { punkt: q, ...b } = p;
  if (!TeilBezug.safeParse(b).success) ctx.addIssue({ code: "custom", message: "TeilBezug erwartet" });
  if (q !== undefined && !Vec3.safeParse(q).success) ctx.addIssue({ code: "custom", message: "punkt: [x,y,z] erwartet" });
});
const ecke = { ecke: Vec3.optional(), mitte: Vec3.optional(), auf: TeilBezug.optional() };
const eckePruefen = (p: {ecke?: unknown; mitte?: unknown}) => (p.ecke === undefined) !== (p.mitte === undefined);
export const PARAMETER: Record<string, z.ZodType> = {
  "koerper.quader": z.strictObject({ ...ecke, groesse: z.tuple([positiv, positiv, positiv]) }).refine(eckePruefen, "ecke oder mitte"),
  "koerper.zylinder": z.strictObject({ ...radial, hoehe: z.number().finite().refine((v) => v !== 0), achse: vektor.optional(), auf: TeilBezug.optional() }).refine(radiusPruefen, "radius oder durchmesser"),
  "koerper.kugel": z.strictObject(radial).refine(radiusPruefen, "radius oder durchmesser"),
  "kurven.rechteck": z.strictObject({ ...ecke, groesse: z.tuple([positiv, positiv]) }).refine(eckePruefen, "ecke oder mitte"),
  "kurven.kreis": z.strictObject({ mitte: Vec3, radius: positiv, auf: TeilBezug.optional() }),
  "kurven.polylinie": z.strictObject({ punkte: z.array(Vec3).min(2).max(1000), geschlossen: z.boolean() }).refine((p) => !p.geschlossen || p.punkte.length >= 3, "Geschlossene Polylinie benötigt mindestens drei Punkte"),
  "koerper.bohrung": z.strictObject({ orte: z.array(z.union([Vec3, ortBezug])).min(1).max(100), groesse: z.enum(["M2", "M2.5", "M3", "M4", "M5", "M6", "M8"]), typ: z.enum(["durchgang", "zylinderkopf", "linsenkopf", "senkkopf", "mutter", "einschmelz", "gewinde"]), tiefe: z.union([z.literal("durch"), positiv]).optional(), zugabe: z.number().min(-1).max(2).optional() }),
  "koerper.hochziehen": z.strictObject({ profil: z.string(), hoehe: z.number().finite().refine((v) => v !== 0), boolean: z.enum(["auto", "neu", "vereinen", "abziehen"]).optional() }),
  "bearbeiten.rundung": z.strictObject({ kanten: TeilBezug, radius: positiv, radius2: positiv.optional() }),
  "bearbeiten.fase": z.strictObject({ kanten: TeilBezug, breite: positiv, breite2: positiv.optional(), winkel: z.number().gt(0).lt(90).optional(), flaeche: TeilBezug.optional() }).refine((p) => !(p.breite2 !== undefined && p.winkel !== undefined), "breite2 oder winkel angeben, nicht beides"),
  "bearbeiten.versatz": z.strictObject({ flaechen: TeilBezug, abstand: z.number().finite() }),
  "bearbeiten.mass": z.strictObject({ a: TeilBezug, b: TeilBezug, wert: positiv, bewegt: z.enum(["a", "b", "beide"]).optional() }),
  "transform.verschieben": z.union([z.strictObject({ um: Vec3, kopie: z.boolean().optional() }), z.strictObject({ von: Vec3, nach: Vec3, kopie: z.boolean().optional() })]),
  "transform.drehen": z.strictObject({ achse: z.union([z.enum(["x", "y", "z"]), vektor]), winkel: z.number().finite(), punkt: Vec3.optional(), kopie: z.boolean().optional() }),
  "transform.skalieren": z.union([z.strictObject({ faktor: positiv, bezug: Vec3.optional() }), z.strictObject({ ziel: z.strictObject({ achse: z.enum(["x", "y", "z"]), mm: positiv }), bezug: Vec3.optional() })]),
  "transform.spiegeln": z.strictObject({ ebene: z.union([z.enum(["xy", "yz", "xz"]), z.strictObject({ ursprung: Vec3, normale: vektor }), TeilBezug]), kopie: z.boolean().default(true) }),
  "transform.muster": z.discriminatedUnion("art", [z.strictObject({ art: z.literal("linear"), richtung: vektor, anzahl: z.number().int().min(2).max(200), abstand: z.number().finite() }), z.strictObject({ art: z.literal("kreis"), achse: z.strictObject({ punkt: Vec3, richtung: vektor }), anzahl: z.number().int().min(2).max(200), winkel: z.number().finite().default(360) })]),
  "bearbeiten.schale": z.strictObject({ wand: positiv, offen: TeilBezug.optional() }),
  "bearbeiten.ausschnitt": z.strictObject({ ort: ortBezug, groesse: z.tuple([positiv, positiv, positiv]) }),
  "transform.aufBett": z.strictObject({}),
  // Skizzen – Teile als {objekt: skizze, art: "element", tag | tags | filter}
  "skizze.bedingung": z.strictObject({ art: z.enum(BEDINGUNG_TASTEN.map(([a]) => a) as [string, ...string[]]), elemente: TeilBezug }),
  "kurven.ecke": z.strictObject({ punkte: TeilBezug, radius: positiv.optional(), fase: z.union([positiv, z.tuple([positiv, positiv])]).optional() }).refine((p) => (p.radius === undefined) !== (p.fase === undefined), "radius oder fase"),
  "kurven.versatz": z.strictObject({ element: TeilBezug, abstand: positiv, seite: z.enum(["aussen", "innen"]).optional() }),
  // ein Maß – Skizze (Elemente) oder Körper (Flächen/Kanten); ohne wert legt es das Maß mit dem Istwert an
  "messen.mass": z.strictObject({ teile: z.union([TeilBezug, z.array(TeilBezug).min(1).max(2)]), wert: positiv.optional(), bewegt: z.enum(["a", "b", "beide"]).optional(), art: z.enum(["durchmesser", "radius"]).optional() }),
  "skizze.getrieben": z.strictObject({ mass: TeilBezug }),
  "skizze.konstruktion": z.strictObject({ elemente: TeilBezug, an: z.boolean().optional() }),
  "skizze.spiegeln": z.strictObject({ elemente: TeilBezug, achse: TeilBezug }),
  "skizze.projizieren": z.strictObject({ teile: TeilBezug, konstruktion: z.boolean().optional() }),
  "skizze.muster": z.discriminatedUnion("art", [
    z.strictObject({ art: z.literal("linear"), elemente: TeilBezug, anzahl: z.number().int().min(2).max(200), abstandX: z.number().finite(), abstandY: z.number().finite().optional(), anzahlY: z.number().int().min(1).max(200).optional() }),
    z.strictObject({ art: z.literal("kreis"), elemente: TeilBezug, anzahl: z.number().int().min(2).max(200), mitte: z.tuple([z.number().finite(), z.number().finite()]).optional(), winkel: z.number().finite().optional() }),
  ]),
  "bearbeiten.schraege": z.strictObject({ flaechen: TeilBezug, winkel: z.number().finite(), richtung: z.enum(["oben", "unten", "x", "y", "z"]).optional(), neutral: TeilBezug.optional() }),
  "koerper.gewinde": z.strictObject({
    art: z.enum(["aussen", "innen"]).optional(),
    groesse: z.string().max(16).optional(),
    durchmesser: positiv.optional(),
    steigung: positiv.optional(),
    laenge: positiv.optional(),
    spiel: z.number().finite().min(-0.5).max(1.5).optional(),
    links: z.boolean().optional(),
    basis: Vec3.optional(),
    achse: Vec3.optional(),
    ziel: z.string().min(1).optional(),
  }),
  "koerper.rippe": z.strictObject({
    start: Vec3.optional(),
    ende: Vec3.optional(),
    dicke: positiv.optional(),
    hoehe: positiv.optional(),
    richtung: Vec3.optional(),
    lage: z.enum(["mittig", "links", "rechts"]).optional(),
    ziel: z.string().min(1).optional(),
  }),
  "bearbeiten.flaecheEntfernen": z.strictObject({
    ziel: z.string().min(1).optional(),
    flaechen: z.array(z.number().int().positive()).optional(),
  }),
  "bearbeiten.rundungAendern": z.strictObject({
    ziel: z.string().min(1).optional(),
    flaechen: z.array(z.number().int().positive()).optional(),
    mass: positiv,
    art: z.enum(["rundung", "fase"]).optional(),
  }),
  "bearbeiten.flaecheTeilen": z.strictObject({
    ziel: z.string().min(1).optional(),
    flaechen: z.array(z.number().int().positive()).optional(),
    punkt: Vec3.optional(),
    normale: Vec3.optional(),
    achse: z.enum(["x", "y", "z"]).optional(),
    position: z.number().finite().optional(),
  }),
  "bearbeiten.verdicken": z.strictObject({
    ziel: z.string().min(1).optional(),
    flaechen: z.array(z.number().int().positive()).optional(),
    dicke: positiv,
    richtung: z.enum(["aussen", "innen", "mitte"]).optional(),
  }),
  "kurven.ellipse": z.strictObject({
    mitte: Vec3.optional(),
    a: positiv,
    b: positiv,
    winkel: z.number().finite().optional(),
    normale: Vec3.optional(),
    xAchse: Vec3.optional(),
  }),
  "kurven.spline": z.strictObject({
    punkte: z.array(Vec3).min(2).max(500),
    geschlossen: z.boolean().optional(),
  }),
  "kurven.helix": z.strictObject({
    basis: Vec3.optional(),
    achse: Vec3.optional(),
    radius: positiv,
    steigung: positiv,
    windungen: positiv,
    links: z.boolean().optional(),
  }),
  "koerper.aufwickeln": z.strictObject({
    ziel: z.string().min(1).optional(),
    flaeche: z.number().int().positive().optional(),
    zylinder: z.strictObject({ basis: Vec3, achse: Vec3, xRichtung: Vec3.optional(), radius: positiv }).optional(),
    konturen: z.array(z.array(z.tuple([z.number().finite(), z.number().finite()])).min(3)).min(1).optional(),
    text: z.string().max(200).optional(),
    schrift: z.string().max(120).optional(),
    hoehe: positiv.optional(),
    versatzU: z.number().finite().optional(),
    versatzV: z.number().finite().optional(),
    tiefe: z.number().finite(),
    modus: z.enum(["neu", "vereinen", "abziehen"]).optional(),
  }),
  "objekt.werkstoff": z.strictObject({ werkstoff: z.string().nullable(), dichte: positiv.optional(), name: z.string().max(120).optional() }),
  "messen.stueckliste": z.strictObject({ format: z.enum(["csv", "markdown", "json"]).optional(), umfang: z.enum(["sichtbar", "auswahl", "alle"]).optional() }),
  "baugruppe.komponente": z.strictObject({ name: z.string().max(200).optional(), objekte: z.array(z.string().min(1)).optional() }),
  "baugruppe.instanz": z.strictObject({ komponente: z.string().min(1).optional(), versatz: Vec3.optional(), name: z.string().max(200).optional() }),
  "baugruppe.aufloesen": z.strictObject({}),
  "baugruppe.gelenk": z.strictObject({
    art: z.enum(["starr", "dreh", "schiebe", "zylindrisch"]).optional(),
    a: z.string().min(1).optional(),
    b: z.string().min(1).optional(),
    flaecheA: z.number().int().positive().optional(),
    flaecheB: z.number().int().positive().optional(),
    umdrehen: z.boolean().optional(),
    ursprungA: Vec3.optional(),
    achseA: Vec3.optional(),
    ursprungB: Vec3.optional(),
    achseB: Vec3.optional(),
    wert: z.number().finite().optional(),
    versatz: z.number().finite().optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    kopplung: z
      .strictObject({
        quelle: z.string().min(1),
        faktor: z.number().finite(),
        versatz: z.number().finite().optional(),
      })
      .optional(),
    name: z.string().max(200).optional(),
  }),
  "baugruppe.bewegen": z.strictObject({
    gelenk: z.string().min(1).optional(),
    wert: z.number().finite(),
    versatz: z.number().finite().optional(),
  }),
  "baugruppe.koppeln": z.strictObject({
    gelenk: z.string().min(1).optional(),
    quelle: z.string().min(1).nullable(),
    faktor: z.number().finite().optional(),
    versatz: z.number().finite().optional(),
  }),
  "baugruppe.gelenkLoeschen": z.strictObject({
    gelenk: z.string().min(1).optional(),
  }),
  "baugruppe.explosion": z.strictObject({
    art: z.enum(["radial", "x", "y", "z", "stapel"]).optional(),
    faktor: z.number().finite().min(0).max(10).optional(),
    abstand: positiv.optional(),
    zuruecksetzen: z.boolean().optional(),
  }),
  "normteil.einfuegen": z.strictObject({
    art: z
      .enum([
        "schraube_zylinder",
        "schraube_senkkopf",
        "mutter",
        "scheibe",
        "kugellager",
        "aluprofil",
        "einschmelzmutter",
        "nema",
        "linearfuehrung",
        "gt2_riemenscheibe",
        "hammermutter",
      ])
      .optional(),
    groesse: z.string().min(1).max(32).optional(),
    laenge: positiv.optional(),
    mitGewinde: z.boolean().optional(),
    position: Vec3.optional(),
    alsKomponente: z.boolean().optional(),
  }),
  "datei.zeichnung": z.strictObject({
    format: z.enum(["svg", "dxf", "pdf"]).optional(),
    blatt: z.enum(["a4", "a3"]).optional(),
    ansicht: z.enum(["alle4", "vorne", "oben", "rechts", "iso"]).optional(),
    verdeckt: z.boolean().optional(),
    masse: z.boolean().optional(),
    mittellinien: z.boolean().optional(),
    bohrungen: z.boolean().optional(),
    stueckliste: z.boolean().optional(),
    ballons: z.boolean().optional(),
    eigeneMasse: z
      .array(
        z.discriminatedUnion("art", [
          z.strictObject({
            art: z.literal("abstand"),
            ansicht: z.enum(["vorne", "oben", "rechts"]),
            von: z.tuple([z.number().finite(), z.number().finite()]),
            bis: z.tuple([z.number().finite(), z.number().finite()]),
            versatz: z.number().finite().optional(),
            text: z.string().max(80).optional(),
            toleranz: z.string().max(32).optional(),
          }),
          z.strictObject({
            art: z.literal("hinweis"),
            ansicht: z.enum(["vorne", "oben", "rechts"]),
            punkt: z.tuple([z.number().finite(), z.number().finite()]),
            text: z.string().min(1).max(120),
            ziel: z.tuple([z.number().finite(), z.number().finite()]).optional(),
          }),
          z.strictObject({
            art: z.literal("winkel"),
            ansicht: z.enum(["vorne", "oben", "rechts"]),
            scheitel: z.tuple([z.number().finite(), z.number().finite()]),
            schenkelA: z.tuple([z.number().finite(), z.number().finite()]),
            schenkelB: z.tuple([z.number().finite(), z.number().finite()]),
            radius: positiv.optional(),
            text: z.string().max(80).optional(),
            toleranz: z.string().max(32).optional(),
          }),
          z.strictObject({
            art: z.literal("radius"),
            ansicht: z.enum(["vorne", "oben", "rechts"]),
            mitte: z.tuple([z.number().finite(), z.number().finite()]),
            punkt: z.tuple([z.number().finite(), z.number().finite()]),
            typ: z.enum(["R", "D"]).optional(),
            text: z.string().max(80).optional(),
            toleranz: z.string().max(32).optional(),
          }),
        ]),
      )
      .max(60)
      .optional(),
    detail: z
      .strictObject({
        ansicht: z.enum(["vorne", "oben", "rechts"]).optional(),
        mitte: z.tuple([z.number().finite(), z.number().finite()]),
        radius: positiv,
        faktor: z.number().finite().min(1.2).max(10).optional(),
        titel: z.string().max(6).optional(),
      })
      .nullable()
      .optional(),
    vereinfachen: z.boolean().optional(),
    schnitt: z.enum(["x", "y", "z"]).nullable().optional(),
    schnittPos: z.number().finite().optional(),
    allgemeintoleranz: z.string().max(60).optional(),
    oberflaeche: z.string().max(40).optional(),
    titel: z.string().max(200).optional(),
  }),
  "blech.basis": z.strictObject({
    breite: positiv.optional(),
    tiefe: positiv.optional(),
    dicke: positiv.optional(),
    werkstoff: z.string().min(1).max(32).optional(),
    profil: z.string().min(1).optional(),
  }),
  "blech.flansch": z.strictObject({
    koerper: z.string().min(1).optional(),
    kante: z.number().int().positive().optional(),
    kanten: z.array(z.number().int().positive()).min(1).optional(),
    laenge: positiv.optional(),
    winkel: z.number().finite().min(-180).max(180).optional(),
    radius: positiv.optional(),
    position: z.enum(["biegungAussen", "innen", "aussen"]).optional(),
    breite: positiv.optional(),
    freistich: z.number().finite().min(0).optional(),
  }),
  "blech.abwickeln": z.strictObject({
    koerper: z.string().min(1).optional(),
    referenzFlaeche: z.number().int().positive().optional(),
    kFaktor: z.number().finite().min(0).max(1).optional(),
    alsKoerper: z.boolean().optional(),
    format: z.enum(["dxf", "svg"]).optional(),
  }),
  "messen.eigenschaften": z.strictObject({
    umfang: z.enum(["auswahl", "sichtbar", "alle"]).optional(),
  }),
  // 1.6 Freiform & organisches 3D-Modellieren
  "freiform.grundform": z.strictObject({
    art: z.enum(["quadkugel", "quader", "zylinder", "torus", "schale", "schaedel"]),
    mitte: Vec3.optional(),
    radius: positiv.optional(),
    groesse: z.tuple([positiv, positiv, positiv]).optional(),
    hoehe: positiv.optional(),
    rohrRadius: positiv.optional(),
    wand: positiv.optional(),
    segmente: z.number().int().min(1).max(24).optional(),
    subdStufe: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
    symmetrieX: z.boolean().optional(),
    schaerfe: z.number().finite().min(0).max(1).optional(),
    name: z.string().max(200).optional(),
  }),
  "freiform.ausKoerper": z.strictObject({
    ziel: z.string().min(1).optional(),
    zielKantenLaengeMm: positiv.optional(),
    iterationen: z.number().int().min(0).max(8).optional(),
    symmetrieX: z.boolean().optional(),
    behalten: z.boolean().optional(),
    mitGitter: z.boolean().optional(),
    gitterAufloesung: z.tuple([z.number().int().min(2).max(6), z.number().int().min(2).max(6), z.number().int().min(2).max(6)]).optional(),
  }),
  "freiform.auswahl": z.strictObject({
    ziel: z.string().min(1).optional(),
    elementArt: z.enum(["punkt", "kante", "flaeche"]),
    indizes: z.array(z.number().int().nonnegative()).optional(),
    richtung: z.union([z.enum(["+x", "-x", "+y", "-y", "+z", "-z"]), vektor]).optional(),
    normalenWinkel: z.number().finite().min(0).max(180).optional(),
    bereich: z.strictObject({ min: Vec3, max: Vec3 }).optional(),
    symmetrieSeite: z.enum(["+x", "-x", "mitte"]).optional(),
    treffer: Vec3.optional(),
    schleife: z.enum(["loop", "ring"]).optional(),
    modus: z.enum(["ersetzen", "dazu", "abziehen"]).optional(),
  }),
  "freiform.extrudieren": z.strictObject({
    ziel: z.string().min(1).optional(),
    abstand: z.number().finite(),
    vektor: vektor.optional(),
    einzeln: z.boolean().optional(),
    skalierung: positiv.optional(),
    flaechen: z.array(z.number().int().nonnegative()).optional(),
    richtung: z.union([z.enum(["+x", "-x", "+y", "-y", "+z", "-z"]), vektor]).optional(),
    normalenWinkel: z.number().finite().min(0).max(180).optional(),
    bereich: z.strictObject({ min: Vec3, max: Vec3 }).optional(),
    treffer: Vec3.optional(),
    symmetrieSeite: z.enum(["+x", "-x", "mitte"]).optional(),
  }),
  "freiform.innenversatz": z.strictObject({
    ziel: z.string().min(1).optional(),
    abstand: positiv.optional(),
    faktor: z.number().finite().min(0.02).max(0.95).optional(),
    tiefe: z.number().finite().optional(),
    einzeln: z.boolean().optional(),
    flaechen: z.array(z.number().int().nonnegative()).optional(),
    richtung: z.union([z.enum(["+x", "-x", "+y", "-y", "+z", "-z"]), vektor]).optional(),
    normalenWinkel: z.number().finite().min(0).max(180).optional(),
    bereich: z.strictObject({ min: Vec3, max: Vec3 }).optional(),
    treffer: Vec3.optional(),
  }),
  "freiform.schleife": z.strictObject({
    ziel: z.string().min(1).optional(),
    kante: z.number().int().nonnegative().optional(),
    treffer: Vec3.optional(),
    anzahl: z.number().int().min(1).max(16).optional(),
    verschiebung: z.number().finite().min(-1).max(1).optional(),
  }),
  "freiform.fase": z.strictObject({
    ziel: z.string().min(1).optional(),
    breite: positiv,
    segmente: z.number().int().min(1).max(4).optional(),
    kanten: z.array(z.number().int().nonnegative()).optional(),
    richtung: z.union([z.enum(["+x", "-x", "+y", "-y", "+z", "-z"]), vektor]).optional(),
    bereich: z.strictObject({ min: Vec3, max: Vec3 }).optional(),
    treffer: Vec3.optional(),
  }),
  "freiform.bruecke": z.strictObject({
    ziel: z.string().min(1).optional(),
    flaechen: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]).optional(),
    vonTreffer: Vec3.optional(),
    nachTreffer: Vec3.optional(),
    segmente: z.number().int().min(1).max(8).optional(),
    verdrehung: z.number().int().optional(),
  }),
  "freiform.loeschen": z.strictObject({
    ziel: z.string().min(1).optional(),
    aktion: z.enum(["flaeche", "flaecheUndFuellen", "lochSchliessen", "punkteVerschmelzen"]),
    elemente: z.array(z.number().int().nonnegative()).optional(),
    verschmelzenMm: positiv.optional(),
  }),
  "freiform.schaerfe": z.strictObject({
    ziel: z.string().min(1).optional(),
    wert: z.number().finite().min(0).max(1),
    elementArt: z.enum(["kante", "punkt"]).optional(),
    kanten: z.array(z.number().int().nonnegative()).optional(),
    punkte: z.array(z.number().int().nonnegative()).optional(),
    richtung: z.union([z.enum(["+x", "-x", "+y", "-y", "+z", "-z"]), vektor]).optional(),
    bereich: z.strictObject({ min: Vec3, max: Vec3 }).optional(),
    treffer: Vec3.optional(),
    schleife: z.enum(["loop", "ring"]).optional(),
  }),
  "freiform.unterteilen": z.strictObject({
    ziel: z.string().min(1).optional(),
    stufe: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    backen: z.boolean().optional(),
  }),
  "freiform.verformen": z.strictObject({
    ziel: z.string().min(1).optional(),
    art: z.enum(["weicherZug", "biegen", "verjuengen", "verdrehen"]).optional(),
    anker: Vec3.optional(),
    versatz: Vec3.optional(),
    drehung: z.strictObject({ achse: z.union([z.enum(["x", "y", "z"]), vektor]), winkelGrad: z.number().finite() }).optional(),
    skalierung: z.union([positiv, z.tuple([positiv, positiv, positiv])]).optional(),
    radius: positiv.optional(),
    kurve: z.enum(["glatt", "kugel", "scharf", "linear", "kuppel"]).optional(),
    achse: z.enum(["x", "y", "z"]).optional(),
    biegeRichtung: z.enum(["x", "y", "z"]).optional(),
    winkelGrad: z.number().finite().optional(),
    faktorStart: positiv.optional(),
    faktorEnde: positiv.optional(),
    potenz: positiv.optional(),
    bereich: z.strictObject({ min: Vec3, max: Vec3 }).optional(),
    punkte: z.array(z.number().int().nonnegative()).optional(),
    symmetrieX: z.boolean().optional(),
    hindernisse: z.array(z.string().min(1)).optional(),
    schutzAbstandMm: z.number().finite().min(0).max(30).optional(),
  }),
  "freiform.pinsel": z.strictObject({
    ziel: z.string().min(1).optional(),
    pinsel: z.enum(["ziehen", "haken", "auftragen", "falte", "abflachen", "kante", "aufblasen", "glaetten", "maskieren"]),
    bahn: z.array(Vec3).min(1).max(2000),
    spline: z.boolean().optional(),
    radius: positiv,
    staerke: z.number().finite().min(-1).max(1),
    kurve: z.enum(["glatt", "kugel", "scharf", "linear", "kuppel"]).optional(),
    normalenGewicht: z.number().finite().min(0).max(1).optional(),
    abstandFaktor: z.number().finite().min(0.05).max(2).optional(),
    aufOberflaecheProjizieren: z.boolean().optional(),
    symmetrieX: z.boolean().optional(),
    symmetrie: z.strictObject({ x: z.boolean(), y: z.boolean(), z: z.boolean(), mittenClipping: z.boolean().optional() }).optional(),
    hindernisse: z.array(z.string().min(1)).optional(),
    schutzAbstandMm: z.number().finite().min(0).max(30).optional(),
  }),
  "freiform.neuVernetzen": z.strictObject({
    ziel: z.string().min(1).optional(),
    zielKantenLaengeMm: z.number().finite().min(0.5).max(30).optional(),
    iterationen: z.number().int().min(1).max(8).optional(),
    symmetrieX: z.boolean().optional(),
    nurNaehte: z.boolean().optional(),
  }),
  "freiform.vereinfachen": z.strictObject({
    ziel: z.string().min(1).optional(),
    zielDreiecke: z.number().int().min(4).optional(),
    faktor: z.number().finite().min(0.05).max(0.95).optional(),
  }),
  "freiform.boolesch": z.strictObject({
    art: z.enum(["vereinen", "abziehen", "schnitt"]),
    ziel: z.string().min(1).optional(),
    werkzeuge: z.array(z.string().min(1)).min(1).optional(),
    spielraumMm: z.number().finite().min(0).max(30).optional(),
    nahtGlaettenMm: z.number().finite().min(0).max(30).optional(),
    werkzeugeBehalten: z.boolean().optional(),
  }),
  "freiform.verdicken": z.strictObject({
    ziel: z.string().min(1).optional(),
    wandMm: z.number().finite().min(0.8).max(30),
    richtung: z.enum(["aussen", "innen", "mitte"]).optional(),
    reparieren: z.boolean().optional(),
  }),
  "freiform.gitter": z.strictObject({
    ziel: z.string().min(1).optional(),
    aktion: z.enum(["anlegen", "ziehen", "backen", "zuruecksetzen"]).optional(),
    aufloesung: z.tuple([z.number().int().min(2).max(6), z.number().int().min(2).max(6), z.number().int().min(2).max(6)]).optional(),
    bereich: z.strictObject({ min: Vec3, max: Vec3 }).optional(),
    punkte: z.array(z.number().int().nonnegative()).optional(),
    filter: z.enum(["+x", "-x", "+y", "-y", "+z", "-z", "mitteX", "mitteY", "mitteZ"]).optional(),
    treffer: Vec3.optional(),
    versatz: Vec3.optional(),
    skalierung: z.union([positiv, z.tuple([positiv, positiv, positiv])]).optional(),
    weicherRadius: positiv.optional(),
    kurve: z.enum(["glatt", "kugel", "scharf", "linear", "kuppel"]).optional(),
    symmetrieX: z.boolean().optional(),
    hindernisse: z.array(z.string().min(1)).optional(),
    schutzAbstandMm: z.number().finite().min(0).max(30).optional(),
  }),
  "freiform.anschmiegen": z.strictObject({
    ziel: z.string().min(1).optional(),
    hindernisse: z.array(z.string().min(1)).min(1).optional(),
    abstandMm: z.number().finite().min(0).max(30).optional(),
    modus: z.enum(["schale", "schutz", "oberflaeche"]).optional(),
    staerke: z.number().finite().min(0.05).max(1).optional(),
    reichweiteMm: positiv.optional(),
    glattStufen: z.number().int().min(0).max(40).optional(),
    symmetrieX: z.boolean().optional(),
  }),
};
export function parameterAnmelden() {
  for (const b of alleBefehle()) if (PARAMETER[b.id]) {
    b.parameterSchema = PARAMETER[b.id];
    const vorher = b.ausfuehren;
    if (vorher && b.id === "koerper.zylinder") b.ausfuehren = async (k) => {
      const p = k.parameter as { achse?: [number,number,number]; mitte?: [number,number,number] } | undefined;
      if (!p?.achse || !p.mitte) return vorher(k);
      let z = k.zustand();
      const alt = z;
      await vorher({ ...k, zustand: () => z, uebernehmen: (_n, neu) => { z = neu; } });
      const n = einheit(p.achse), cos = Math.max(-1,Math.min(1,skalar(n,[0,0,1])));
      const axis = Math.abs(cos) > 0.999999999 ? [1,0,0] as [number,number,number] : einheit(kreuz([0,0,1],n));
      const ids = [...z.szene.objekte.keys()].filter((id) => !alt.szene.objekte.has(id));
      const szene = await matrixAnwenden(k,z.szene,ids,drehung(axis,Math.acos(cos)*180/Math.PI,p.mitte));
      k.uebernehmen("Zylinder", { ...z, szene });
    };
    if (vorher && ["transform.verschieben", "transform.drehen", "transform.skalieren"].includes(b.id)) b.ausfuehren = async (k) => {
      const p = k.parameter as Record<string, any> | undefined;
      if (!p || !(p.um || p.von || p.winkel !== undefined || p.faktor || p.ziel)) return vorher(k);
      let z = k.zustand();
      const original = z;
      let ids = transformIds(z.szene, z.auswahl.objekte);
      if (!ids.length) throw new Error("Erst Objekte auswählen");
      if (p.kopie) {
        let kopie = z;
        await befehl("bearbeiten.duplizieren")!.ausfuehren!({ ...k, parameter: undefined, zustand: () => z, uebernehmen: (_n, neu) => { kopie = neu; } });
        z = kopie; ids = [...z.auswahl.objekte];
      }
      const h = await weltHuelle({ ...k, zustand: () => z }, ids);
      const mitte = h.min.map((v, i) => (v + h.max[i]) / 2) as [number, number, number];
      const matrix = b.id === "transform.verschieben" ? verschiebung(p.um ?? minus(p.nach, p.von))
        : b.id === "transform.drehen" ? drehung(typeof p.achse === "string" ? (p.achse === "x" ? [1,0,0] : p.achse === "y" ? [0,1,0] : [0,0,1]) : p.achse, p.winkel, p.punkt ?? mitte)
        : skalierung(p.faktor ?? p.ziel.mm / (h.max[["x","y","z"].indexOf(p.ziel.achse)] - h.min[["x","y","z"].indexOf(p.ziel.achse)]), p.bezug ?? [mitte[0], mitte[1], h.min[2]]);
      if (!matrix.every(Number.isFinite)) throw new Error("Auswahl hat auf dieser Achse keine Ausdehnung");
      const szene = await matrixAnwenden(k, z.szene, ids, matrix);
      k.uebernehmen(b.name, { szene, auswahl: p.kopie ? z.auswahl : original.auswahl });
    };
  }
}
const punkt = (p: number[]) => `@${p.join(",")}`;
// Rückgabe: beantworteter Ablauf und ggf. die körperlokalen Parameter.
export async function parameterAufloesen(p: Params<"befehl.ausfuehren">, kx: FernKontext): Promise<Params<"befehl.ausfuehren">> {
  if (p.parameter === undefined) return p;
  if (p.antworten?.length) throw new FernFehler("params", "parameter oder antworten angeben");
  const schema = PARAMETER[p.id];
  if (!schema) throw new FernFehler("params", "Dieser Befehl nimmt keine parameter – antworten nutzen");
  const r = schema.safeParse(p.parameter);
  if (!r.success) throw new FernFehler("params", "Ungültige Befehlsparameter", { probleme: r.error.issues.map((i) => ({ pfad: `parameter.${i.path.join(".")}`, text: i.message })) });
  const v = r.data as Record<string, any>;
  let antworten: SkriptAntwort[] = [];
  let auswahl = p.auswahl;
  let parameter: unknown = v;
  const teile = async (b: unknown) => teileAufloesen([TeilBezug.parse(b)], kx);
  let anker = v.ecke ?? v.mitte;
  if (anker && v.auf) {
    const t = await teile(v.auf);
    if (t.length !== 1) throw new FernFehler("params", "auf muss genau eine Fläche treffen");
    anker = `${anker.join(",")}|${t[0].objekt}|${t[0].tag}`;
  } else if (anker) anker = anker.join(",");
  switch (p.id) {
    case "koerper.quader": case "kurven.rechteck":
      antworten = [...(v.mitte ? ["bezug=mitte"] : []), `@${anker}`, v.groesse.slice(0, 2).join(" "), ...(p.id === "koerper.quader" ? [String(v.groesse[2])] : [])]; break;
    case "koerper.zylinder": case "koerper.kugel": case "kurven.kreis":
      if (v.achse && v.auf) throw new FernFehler("params", "achse oder auf angeben");
      antworten = [`@${anker}`, String(v.radius ?? v.durchmesser / 2), ...(p.id === "koerper.zylinder" ? [String(v.hoehe)] : [])]; break;
    case "kurven.polylinie": antworten = v.punkte.map(punkt); antworten.push(v.geschlossen ? punkt(v.punkte[0]) : "fertig"); break;
    case "koerper.bohrung": {
      antworten = [`groesse=${v.groesse}`, `typ=${v.typ}`, "passung=normal", "tropfen=auto"];
      if (v.zugabe !== undefined) antworten.push(`zugabeLoch=${v.zugabe}`);
      if (typeof v.tiefe === "number") antworten.push("ende=tiefe", String(v.tiefe));
      else antworten.push("ende=alles");
      for (const ort of v.orte) {
        if (Array.isArray(ort)) antworten.push(punkt(ort));
        else { const { punkt: q, ...b } = ort; const t = await teile(b); if (t.length !== 1 || !q) throw new FernFehler("params", "Bohrort benötigt genau eine Fläche und punkt"); antworten.push({ punkt: q, objekt: t[0].objekt, tag: t[0].tag }); }
      }
      antworten.push("fertig"); break;
    }
    case "koerper.hochziehen": auswahl = { objekte: [objektId(v.profil)] }; antworten = [String(v.hoehe)]; break;
    case "bearbeiten.rundung":
      auswahl = { teile: [v.kanten] };
      antworten = [...(v.radius2 !== undefined ? [`radius2=${v.radius2}`] : []), String(v.radius)];
      parameter = undefined;
      break;
    case "bearbeiten.fase": {
      const f = v.flaeche ? await teile(v.flaeche) : null;
      if (f && (f.length !== 1 || f[0].art !== "flaeche")) throw new FernFehler("params", "flaeche muss genau eine Bezugsfläche treffen");
      auswahl = { teile: [v.kanten, ...(f ? [f[0]] : [])] };
      antworten = [...(v.breite2 !== undefined ? [`breite2=${v.breite2}`] : []), ...(v.winkel !== undefined ? [`winkel=${v.winkel}`] : []), String(v.breite)];
      parameter = undefined;
      break;
    }
    case "bearbeiten.versatz": parameter = { flaechen: await teile(v.flaechen) }; antworten = [String(v.abstand)]; break;
    case "bearbeiten.mass": {
      const a = await teile(v.a), b = await teile(v.b);
      if (a.length !== 1 || b.length !== 1 || a[0].objekt !== b[0].objekt) throw new FernFehler("params", "Maß benötigt zwei Flächen desselben Körpers");
      const o = zustand.peek().szene.objekte.get(a[0].objekt);
      if (o?.art !== "koerper") throw new FernFehler("params", "Maß benötigt einen Körper");
      const info = await infoVon(o.handle);
      const fa = info.flaechen.find((f) => f.tag === a[0].tag), fb = info.flaechen.find((f) => f.tag === b[0].tag);
      if (!fa || !fb) throw new FernFehler("params", "Maßflächen fehlen");
      if (!fa.ebene || !fb.ebene || Math.abs(skalar(einheit(fa.ebene.normale),einheit(fb.ebene.normale))) < 0.999999) throw new FernFehler("params", "Maß benötigt parallele ebene Flächen");
      const d = minus(anwenden(o.platzierung,fb.mitte), anwenden(o.platzierung,fa.mitte)); const achse = d.map(Math.abs).indexOf(Math.max(...d.map(Math.abs)));
      parameter = { id: o.id, achse: ["x", "y", "z"][achse], wert: v.wert, anker: v.bewegt === "a" ? (d[achse] > 0 ? "max" : "min") : v.bewegt === "b" ? (d[achse] > 0 ? "min" : "max") : achse === 2 ? "min" : "mitte" }; break;
    }
    case "skizze.bedingung": case "kurven.ecke": case "kurven.versatz": {
      const t = await teile(p.id === "skizze.bedingung" ? v.elemente : p.id === "kurven.ecke" ? v.punkte : v.element);
      if (!t.length || t.some((x) => x.art !== "element") || new Set(t.map((x) => x.objekt)).size !== 1) throw new FernFehler("params", "Teile einer Skizze erwartet: {objekt, art: \"element\", tag | tags | filter}");
      auswahl = { teile: t };
      if (p.id === "skizze.bedingung") parameter = { art: v.art };
      else if (p.id === "kurven.ecke") parameter = Array.isArray(v.fase) ? { art: "fase", wert: v.fase[0], wert2: v.fase[1] } : { art: v.fase !== undefined ? "fase" : "rundung", wert: v.fase ?? v.radius };
      else {
        if (t.length !== 1) throw new FernFehler("params", "Versatz: genau ein Element der Kette");
        parameter = undefined;
        antworten = [...(v.seite ? [`seite=${v.seite}`] : []), String(v.abstand)];
      }
      break;
    }
    case "messen.mass": {
      const t = (await Promise.all((Array.isArray(v.teile) ? v.teile : [v.teile]).map((b: unknown) => teile(b)))).flat();
      if (!t.length || t.length > 2) throw new FernFehler("params", `Ein Maß nimmt ein oder zwei Teile (getroffen: ${t.length})`);
      const skizze = t.every((x) => x.art === "element");
      if (!skizze && t.some((x) => x.art === "element")) throw new FernFehler("params", "Skizzenelemente und Körperteile nicht mischen");
      if (skizze && new Set(t.map((x) => x.objekt)).size > 1) throw new FernFehler("params", "Ein Skizzenmaß nimmt Teile einer Skizze – beide Bezüge aus derselben Skizze");
      if (skizze && v.bewegt) throw new FernFehler("params", "bewegt gilt nur für Körpermaße (zwei Flächen)");
      auswahl = { teile: t };
      // Körperteile auch als parameter.teile: die Weiche in skizze/werkzeuge.ts nimmt dann das Körpermaß, selbst wenn
      // im Fenster des Nutzers eine Skizze offen ist
      parameter = skizze ? undefined : { teile: t };
      antworten = [...(v.bewegt ? [`bewegt=${v.bewegt}`] : []), ...(v.art ? [`${skizze ? "rund" : "art"}=${v.art}`] : []), v.wert !== undefined ? String(v.wert) : "fertig"];
      break;
    }
    case "skizze.getrieben": {
      const t = await teile(v.mass);
      const o = t.length === 1 ? zustand.peek().szene.objekte.get(t[0].objekt) : undefined;
      if (t.length !== 1 || t[0].art !== "element" || o?.art !== "skizze" || !o.modell.masse.some((m) => m.n === t[0].tag)) throw new FernFehler("params", "Genau ein Skizzenmaß: {objekt, art: \"element\", tag | filter: {typ: \"mass\"}}");
      parameter = { skizze: o.id, n: t[0].tag };
      break;
    }
    case "skizze.konstruktion": {
      const t = await teile(v.elemente);
      if (!t.length || t.some((x) => x.art !== "element") || new Set(t.map((x) => x.objekt)).size !== 1) throw new FernFehler("params", "Teile einer Skizze erwartet: {objekt, art: \"element\", tag | tags | filter}");
      auswahl = { teile: t };
      parameter = v.an !== undefined ? { an: v.an } : {};
      break;
    }
    case "skizze.spiegeln": {
      const el = await teile(v.elemente);
      const ac = await teile(v.achse);
      if (!el.length || el.some((x) => x.art !== "element") || ac.length !== 1 || ac[0].art !== "element" || new Set([...el, ...ac].map((x) => x.objekt)).size !== 1)
        throw new FernFehler("params", "Elemente und genau eine Achsenlinie derselben Skizze erwartet");
      auswahl = { objekte: [el[0].objekt], teile: el };
      parameter = { achse: ac[0].tag };
      break;
    }
    case "skizze.projizieren": {
      const t = await teile(v.teile);
      if (!t.length || t.some((x) => x.art !== "kante" && x.art !== "flaeche")) throw new FernFehler("params", "Kanten oder Flächen eines Körpers erwartet");
      parameter = { teile: t, ...(v.konstruktion !== undefined && { konstruktion: v.konstruktion }) };
      break;
    }
    case "skizze.muster": {
      const el = await teile(v.elemente);
      if (!el.length || el.some((x) => x.art !== "element") || new Set(el.map((x) => x.objekt)).size !== 1)
        throw new FernFehler("params", "Elemente einer Skizze erwartet: {objekt, art: \"element\", tag | tags | filter}");
      auswahl = { objekte: [el[0].objekt], teile: el };
      parameter = v.art === "linear"
        ? { art: "linear", anzahl: v.anzahl, abstandX: v.abstandX, abstandY: v.abstandY, anzahlY: v.anzahlY }
        : { art: "kreis", anzahl: v.anzahl, mitte: v.mitte, winkel: v.winkel };
      break;
    }
    case "bearbeiten.schraege": {
      const fl = await teile(v.flaechen);
      if (!fl.length || fl.some((x) => x.art !== "flaeche") || new Set(fl.map((x) => x.objekt)).size !== 1)
        throw new FernFehler("params", "Flächen eines Körpers erwartet");
      const nf = v.neutral ? await teile(v.neutral) : undefined;
      if (nf && (nf.length !== 1 || nf[0].art !== "flaeche" || nf[0].objekt !== fl[0].objekt))
        throw new FernFehler("params", "Neutralebene muss eine Fläche desselben Körpers sein");
      parameter = {
        flaechen: fl.map((x) => ({ objekt: x.objekt, tag: x.tag })),
        winkel: v.winkel,
        ...(v.richtung && { richtung: v.richtung }),
        ...(nf && { neutral: { objekt: nf[0].objekt, tag: nf[0].tag } }),
      };
      break;
    }
    case "transform.verschieben": break;
    case "transform.drehen": case "transform.skalieren": break;
    case "transform.spiegeln":
      if (typeof v.ebene === "string") parameter = { ...v, ebene: { ursprung: [0, 0, 0], normale: v.ebene === "xy" ? [0, 0, 1] : v.ebene === "yz" ? [1, 0, 0] : [0, 1, 0] } };
      else if (!("ursprung" in v.ebene)) { const t = await teile(v.ebene); if (t.length !== 1) throw new FernFehler("params", "Spiegelebene muss eine Fläche sein"); const o = zustand.peek().szene.objekte.get(t[0].objekt); if (o?.art !== "koerper") throw new FernFehler("params", "Körperfläche erwartet"); const f = (await infoVon(o.handle)).flaechen.find((f) => f.tag === t[0].tag); if (!f?.ebene) throw new FernFehler("params", "Ebene Fläche erwartet"); parameter = { ...v, ebene: { ursprung: anwenden(o.platzierung, f.ebene.ursprung), normale: minus(anwenden(o.platzierung, f.ebene.normale), anwenden(o.platzierung, [0,0,0])) } }; }
      antworten = ["fertig"]; break;
    case "transform.muster": antworten = ["fertig"]; break;
    case "bearbeiten.schale": auswahl = v.offen ? { teile: [v.offen] } : auswahl; antworten = [String(v.wand), "fertig"]; break;
    case "bearbeiten.ausschnitt": { const { punkt: q, ...b } = v.ort; const t = await teile(b); if (t.length !== 1) throw new FernFehler("params", "Ausschnittort muss genau ein Teil treffen"); const o = zustand.peek().szene.objekte.get(t[0].objekt); if (o?.art !== "koerper") throw new FernFehler("params", "Körper erwartet"); const info = await infoVon(o.handle); const f = [...info.flaechen, ...info.kanten].find((f) => f.tag === t[0].tag)!; antworten = [punkt(q ?? anwenden(o.platzierung, f.mitte)), v.groesse.join(" "), "fertig"]; break; }
    default: {
      if (p.id.startsWith("freiform.")) {
        const obj = { ...(v as Record<string, unknown>) };
        if (typeof obj.ziel === "string") obj.ziel = objektId(obj.ziel);
        if (Array.isArray(obj.werkzeuge)) obj.werkzeuge = (obj.werkzeuge as string[]).map((w) => objektId(w));
        if (Array.isArray(obj.hindernisse)) obj.hindernisse = (obj.hindernisse as string[]).map((h) => objektId(h));
        parameter = obj;
      }
      break;
    }
  }
  return { ...p, parameter: parameter as Record<string, unknown>, antworten, ...(auswahl && { auswahl }) };
}
