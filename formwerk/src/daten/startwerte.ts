// Startwerte (F13 §1.2, Louis 27.10.: die 0,4er-Werte): feste Zahlen, mit denen ein Parameter neu beginnt. Formwerk
// kennt seit 0.8.6 keinen Drucker mehr – was früher aus dem Druckerprofil kam, ist jetzt ein sichtbarer Parameter
// (Spiel, Zugabe, Fase) mit diesem Startwert oder eine feste Grenze/Formregel. Felder zeigen den Startwert als
// „◇ Startwert 0,2“ (Feld.startwert, befehle/rahmen.ts); „zuletzt benutzt“ (vorgabenLesen) geht vor.
//
// Quelle ist das frühere Profil „generisch 0,4 · PLA · Standard“ (in allen geometrischen Werten gleich „Bear 0,4 · PLA ·
// Standard“): Düse 0,4, Schicht und erste Schicht 0,2, Linie 0,45. Jede Zahl nennt im Kommentar, was sie war
// („war: …“, Pfade wie das frühere PROFIL_FELDER). Bezug wie dort: „Ø“ = auf den Durchmesser, „je Seite“ = jede Wand.
// Rein, tief eingefroren; scripts/startwerte-test.ts hält die Tabelle als Schnappschuss fest.

import type { Zugabe } from "./normteile.ts";

function einfrieren<T>(o: T): T {
  if (o !== null && typeof o === "object") {
    for (const v of Object.values(o)) einfrieren(v);
    Object.freeze(o);
  }
  return o;
}

export const STARTWERTE = einfrieren({
  // Zugaben (mm): ein gedrucktes Innenloch fällt kleiner aus – die Zugabe kommt ins Modell (Bohrung, Erzeuger)
  zugabe: {
    loch: 0.2, // Ø – war: zugabe.bohrung (Durchgangsloch, Schaft)
    kopf: 0.25, // Ø – war: zugabe.kopf (Senkung für Zylinder-, Linsen- und Senkkopf)
    kopfTiefe: 0.2, // Tiefe der Zylindersenkung – war: zugabe.kopfTiefe = eine Schicht 0,2
    sechskant: 0.25, // Schlüsselweite der Mutterfalle – war: zugabe.sechskant
    mutterTiefe: 0.3, // Tiefe der Mutterfalle – war: zugabe.mutterTiefe
    einschmelz: 0.1, // Ø Loch der Einschmelzmutter – war: zugabe.einschmelz
    kernloch: 0, // Ø Kernloch fürs Eindrehen (Normtabelle gilt schon für 0,4er) – war: zugabe.kernloch
    opferschicht: 0.2, // Dicke der Opferschicht über Taschen zum Boden – war: zugabe.schicht (eine Schicht)
  },
  // Spiele (mm): Luft zwischen zwei Teilen
  spiel: {
    gleiten: 0.2, // je Seite, Gleitsitz in XY (Bajonett) – war: passung.spielGleiten
    gehaeuse: 0.2, // je Seite, Deckel ↔ Boden – war: passung.spielGehaeuse
    scharnier: 0.3, // je Seite, radial Stift ↔ Bohrung – war: passung.scharnierSpalt
    inlayK: 0.05, // je Seite UND je Teil (Fuge = k_Tasche + k_Inlay + g) – war: passung.inlayK
    knopfStufe: 0.1, // Ø, Passungsstufen des Drehknopfs ± – war: passung.knopfStufe
    bohrungLiegend: 0.1, // Ø, liegend gedruckte Bohrung (Kataloge) – war: passung.bohrungLiegend
  },
  // Fasen am Boden (45°-Schenkel, mm) gegen den Elefantenfuß
  fase: {
    bodenfaseGehaeuse: 0.4, // war: bettfase.gehaeuse
    bodenfaseGridfinity: 0.4, // war: bettfase.gridfinity
  },
  // Grenzen (mm): nur Hinweise und Prüfungen, keine Geometrie
  grenze: {
    wand: 0.9, // dünnste sichere Wand – war: minWand = 2 × Linie 0,45
    steg: 0.4, // schmalster erhabener Steg – war: stegMin = 0,96 × Düse = 0,384, gerundet
    spalt: 0.4, // schmalster Spalt, Gravur oder Fuge – war: spaltMin = 1,0 × Düse
  },
  // Höhen (mm), früher in Schichten gezählt
  hoehe: {
    magnetDecke: 0.4, // Decke über einem eingeschlossenen Magneten – war: abdeckungSchichten 2 × Schicht 0,2
    magnetLuft: 0.3, // Luft über einem eingeschlossenen Magneten – war: max(Brückenreserve 0,1; Düse − Schicht 0,2), aufs Schichtraster aufgerundet (8 × 3: Tasche 3,4)
    knopfKerbe: 0.8, // Tiefe der Zeigerkerbe des Drehknopfs – war: max(2; ⌈0,7 / Schicht⌉) = 4 Schichten à 0,2
    restboden: 0.6, // Boden unter einer Inlay-Tasche – war: 3 × Schicht 0,2
    axialMin: 0.4, // kleinster axialer Spalt am Scharnier – war: 2 × Schicht 0,2
    deckplatteMin: 0.8, // dünnste Deckplatte am Bajonett – war: 4 × Schicht 0,2
    inlayRest: 0.6, // Rest über der Tasche beim Inlay – war: 2 × schichtMax 0,3
  },
  // Linienmaße (mm), früher aus der Linienbreite 0,45 bzw. Düse 0,4 abgeleitet
  linie: {
    rille: 0.5, // Rillentiefe am Drehknopf – war: max(0,5; 0,8 × Düse 0,4)
    zeigerBreite: 0.9, // Breite des Zeigers am Drehknopf – war: 2 × Linie 0,45
    saeuleZuschlag: 1.8, // Zuschlag der Schraubsäule zum Loch – war: 4 × Linie 0,45
    masshaltigMin: 1.35, // kleinster Ø, der noch maßhaltig druckt (nur Hinweis) – war: 3 × Linie 0,45
  },
  // Ablage (mm): Abstände zwischen Teilen
  ablage: {
    abstand: 6, // Teile eines Erzeugers nebeneinander – war: ablageAbstand
    exportAbstand: 10, // „Flach legen“ beim Export – war: Bettanordnung 10
    ausschnittLuecke: 15, // Ausschnitt-Stücke rechts neben der Szene – war: Passprobe 15
  },
  // Bajonett (F6b): Bestandswerte der 0,4er (ohne probeZugabe – den Probering gibt es nicht mehr)
  bajonett: {
    nasenTiefe: 1.5, // war: bajonett.nasenTiefe
    nasenHoehe: 3, // war: bajonett.nasenHoehe
    nasenLage: 3, // war: bajonett.nasenLage
    halsWand: 2, // war: bajonett.halsWand = max(2; 2 × Linie 0,45 + 0,3)
    deckplatte: 2, // war: bajonett.deckplatte
    einfuehrung: 0.5, // war: bajonett.einfuehrung
    rastSanft: 0.2, // je Seite – war: bajonett.rastSanft
    rastFest: 0.35, // je Seite – war: bajonett.rastFest
    rastRadius: 1, // war: bajonett.rastRadius
    verankerung: 0.3, // war: bajonett.verankerung
    stegMin: 3, // war: bajonett.stegMin
    restWand: 1.5, // war: bajonett.restWand
    randMin: 2, // war: max(bajonett.randMin 2; randSchichten 4 × Schicht 0,2)
    ablageAbstand: 10, // war: bajonett.ablageAbstand
    kernUeberstand: 0.01, // war: bajonett.kernUeberstand
    winkelRaster: 5, // Grad – war: bajonett.winkelRaster
    vorschauRuhe: 300, // ms bis zum Kernbau – war: bajonett.vorschauRuhe
  },
  // Scharnier (F7): Bestandswerte der 0,4er (ohne spielprobeSchritt – die Spielprobe gibt es nicht mehr)
  scharnier: {
    durchmesser: 6, // Knöchel-Ø, wenn „0 = auto“ – war: scharnier.durchmesserVorgabe (0,4er)
    stift: 1.75, // Filamentstift-Ø – war: Wahl stift=1.75
    stiftSpiel: 0.05, // Ø, Zusatzspiel des Stifts im Klappenteil – war: scharnier.stiftSpiel
    axialRaster: 0.05, // Raster axialer Spalte – war: scharnier.axialRaster
    kegelRadiusMin: 1.5, // war: scharnier.kegelRadiusMin
    versatzZugabe: 0.5, // Reserve neben der Schließhülle – war: scharnier.versatzZugabe
    einbindungMin: 1, // Mindest-Einbindung der Lasche – war: scharnier.einbindungMin
  },
  // Magnettaschen (F6a): Spiel auf den Ø = Reserve der Art + Lochzugabe 0,2, Luft über dem Magneten bei offenen Taschen
  magnet: {
    spiel: {
      pressen: 0.2, // Ø – war: magnet.reserveDurchmesser.pressen 0 + zugabe.bohrung 0,2
      eingeschlossen: 0.3, // Ø – war: magnet.reserveDurchmesser.eingeschlossen 0,1 + zugabe.bohrung 0,2
      kleben: 0.45, // Ø – war: magnet.reserveDurchmesser.kleben 0,25 + zugabe.bohrung 0,2
    },
    luftOffen: {
      pressen: 0.1, // war: magnet.tiefeOffen.pressen
      kleben: 0.2, // war: magnet.tiefeOffen.kleben
    },
    sockelSpitze: 0.5, // Radius an der Sockel-Kegelspitze – war: magnet.sockelSpitze
  },
  // STL-Zerleger (0.95): Bettmaß, in das jedes Teil passen muss – sichtbarer Parameter, kein Druckerprofil
  zerleger: {
    bettX: 250, // war: bett[0] im Profil „generisch 0,4“
    bettY: 210, // war: bett[1] im Profil „generisch 0,4“
    bettZ: 210, // war: bett[2] im Profil „generisch 0,4“
  },
});

export type Startwerte = typeof STARTWERTE;

// Die Zugaben als frisches, änderbares Objekt (Bohrung, Erzeuger, Tests)
export const startZugabe = (): Zugabe => ({ ...STARTWERTE.zugabe });

// Die Startwerte flach unter ihren Pfaden („spiel.gehaeuse“ → 0,2) – für Tests, Anzeigen und Fern-Hilfen
export function startwertPfade(): Record<string, number> {
  const aus: Record<string, number> = {};
  const gehen = (o: object, vorne: string) => {
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "number") aus[`${vorne}${k}`] = v;
      else gehen(v as object, `${vorne}${k}.`);
    }
  };
  gehen(STARTWERTE, "");
  return aus;
}
