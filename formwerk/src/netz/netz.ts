// Netz-Grundlagen ohne WASM: exakt verschweißen und aufräumen, Kanten-Tabelle, Manifold-Prüfung, Volumen,
// Hülle, Teile, Transformieren. Läuft im Netz-Worker und in Node (Tests), ohne DOM und ohne three.js.
//
// Verschweißen bitgenau wie Blenders STL-Import: gleiche Float32-Bits = gleicher Punkt,
// +0 = −0, NaN nie. Exporter wiederholen dieselben Zahlen, darum reicht das fast immer – und manifold-3d erwartet
// genau das. Degenerierte und gleichsinnig doppelte Dreiecke fallen weg, gegensinnige Duplikate (innere Doppelwand
// zweier sich berührender Körper) werden nur gezählt, nicht still gelöscht. Alles in Typed Arrays und offenen
// Hash-Tabellen: 1 Mio. Dreiecke als Suppe (3 Mio. Punkte) in deutlich unter einer Sekunde.

import { inGefuehrt } from "../befehle/fassung.ts";
import { type Aufbereitung, GRENZE_DREIECKE, GRENZE_PUNKTE, NetzFehler, type NetzDaten, type NetzPruefung } from "./typen.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“ (befehle/fassung.ts). Die
// Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  koordinaten: (n: number) => tr`Netz ungültig: ${n} Koordinaten sind keine ganze Zahl Punkte`,
  indizes: (n: number) => tr`Netz ungültig: ${n} Indizes sind keine ganze Zahl Dreiecke`,
  suppe: tr("Netz ungültig: Dreieckssuppe braucht drei Punkte je Dreieck"),
  zuGross: (dreiecke: string, grenze: string) => tr`Netz zu groß: ${dreiecke} Dreiecke (höchstens ${grenze}) – vorher im Slicer oder in Blender ausdünnen`,
  keineDreiecke: tr("Das Netz enthält keine Dreiecke"),
  nachInnen: tr("Windung nach innen (negatives Volumen)"),
  verdreht: [tr("Kante mit verdrehter Windung"), tr("Kanten mit verdrehter Windung")],
} as const;

const zweierPotenz = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(16, n)));

// Bits eines Float32 mit −0 → +0 (sonst wären 0 und −0 zwei Punkte)
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function bits(x: number): number {
  f32[0] = x;
  const b = u32[0];
  return b === 0x80000000 ? 0 : b;
}
const mischen = (a: number, b: number, c: number) => (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)) >>> 0;

export function laengenPruefen(positionen: ArrayLike<number>, indizes?: ArrayLike<number>) {
  if (positionen.length % 3 !== 0) throw new NetzFehler("ungueltig", inGefuehrt() ? tr`Das STL-Teil ist ungültig: ${positionen.length} Koordinaten gehen nicht in ganze Punkte auf` : WERKSTATT_TEXTE.koordinaten(positionen.length));
  const punkte = positionen.length / 3;
  if (indizes && indizes.length % 3 !== 0) throw new NetzFehler("ungueltig", inGefuehrt() ? tr`Das STL-Teil ist ungültig: ${indizes.length} Indizes gehen nicht in ganze Dreiecke auf` : WERKSTATT_TEXTE.indizes(indizes.length));
  const dreiecke = indizes ? indizes.length / 3 : punkte / 3;
  if (!indizes && punkte % 3 !== 0) throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Das STL-Teil ist ungültig: Jedes Dreieck braucht drei Punkte") : WERKSTATT_TEXTE.suppe);
  if (dreiecke > GRENZE_DREIECKE || punkte > GRENZE_PUNKTE)
    throw new NetzFehler(
      "zu-gross",
      inGefuehrt() ? tr`STL-Teil zu groß: ${dreiecke.toLocaleString(gebiet())} Dreiecke (höchstens ${GRENZE_DREIECKE.toLocaleString(gebiet())}) – vorher im Slicer oder in Blender ausdünnen` : WERKSTATT_TEXTE.zuGross(dreiecke.toLocaleString(gebiet()), GRENZE_DREIECKE.toLocaleString(gebiet())),
      { reparierbar: false },
    );
}

// Exakt verschweißen und aufräumen. Ohne `indizes` ist die Eingabe eine Dreieckssuppe (Punkte 3i, 3i+1, 3i+2).
// Ergebnis: neue Arrays (die Eingabe bleibt unverändert), Punkte in Reihenfolge des ersten Auftretens.
// `schweissen: false` lässt gleiche Punkte getrennt (nach dem Auftrennen von Kanten, reparatur.ts) und räumt nur auf.
//
// Aufgetrennte Kanten bleiben getrennt: „Netz reparieren“ trennt Kanten mit mehr als zwei Dreiecken auf, indem es
// Punkte verdoppelt (bitgleiche Kopien, reparatur.ts kantenAuftrennen). Jede spätere Verarbeitung (Anlegen, Boolean,
// Netz-Schnitt, Zerleger, Umwandeln) ruft aufbereiten() mit Schweißen – das darf die Kopien nicht wieder
// zusammenlegen. Die Unterscheidung ist rein topologisch: Entsteht beim Schweißen eine Kante mit mehr als zwei
// Dreiecken, bleibt an ihren Punkten ein Eingabepunkt mit dichtem Fächer eigener Punkt – er gewinnt durch das
// Schweißen nichts und könnte nur Mehrfachkanten anlegen. Punkte mit offenem Fächer (eine Kante am Punkt hat nicht
// genau zwei Dreiecke, z. B. neben einem Restloch) werden je Paar zusammengelegt, nur solange dabei keine zwei
// vollständigen Kanten aufeinanderfallen und kein offener Rand auf eine in der Eingabe vollständige Kante fällt
// (getrenntHalten). Eine Dreieckssuppe (STL) hat keine Topologie und wird immer
// voll verschweißt; ebenso ein Netz, bei dem das Schweißen keine Mehrfachkante anlegt (alles wie bisher). Doppelte
// Schalen und gegensinnig doppelte Körper (ein ganzes Teil fällt verschweißt auf ein anderes) werden immer
// verschweißt; zwei Körper, die sich nur flächig berühren, nicht. Liefert das Getrennthalten mehr Kantenmängel als
// volles Schweißen, gilt volles Schweißen.
// manifold-3d nimmt getrennte bitgleiche Punkte an: es baut die Halbkanten aus den Indizes, je Kante zwei Dreiecke.
// (Eine verschweißte Mehrfachkante mit gleich vielen Dreiecken je Richtung trennt es übrigens selbst auf, lehnt sie
// also nicht ab – sichtbar wurde die zurückgekehrte Kante im Bericht nach Anlegen, Kopie, Laden und Umwandeln.)
export function aufbereiten(positionen: ArrayLike<number>, indizes?: ArrayLike<number>, o: { schweissen?: boolean } = {}): { netz: NetzDaten; aufbereitung: Aufbereitung } {
  if (o.schweissen === false) return aufbereitenMit(positionen, indizes, "keins").ergebnis;
  const voll = aufbereitenMit(positionen, indizes, null);
  if (!indizes || voll.ergebnis.aufbereitung.verschweisst === 0) return voll.ergebnis;
  const sperre = getrenntHalten(indizes, positionen.length / 3, voll.ergebnis.netz, voll.ausNr, voll.ueberlagert!);
  if (!sperre) return voll.ergebnis;
  const getrennt = aufbereitenMit(positionen, indizes, sperre).ergebnis;
  // Sicherung: Getrennthalten darf nie mehr Kantenmängel liefern als volles Schweißen (dann alles wie bisher)
  return kantenMaengel(getrennt.netz.indizes) > kantenMaengel(voll.ergebnis.netz.indizes) ? voll.ergebnis : getrennt;
}

// Dieselbe Regel für Wege mit eigenem Schweißen (analyse/netz.ts verschweissen: Export als 3MF/OBJ/PLY/AMF,
// Geschlossenheit): je Eingabepunkt 1 = getrennt halten, null = alle verschweißen. Gleiche Lage heißt hier bitgleich –
// wer auf einem Raster schweißt, legt die Punkte vorher auf den Vertreter ihrer Rasterzelle. Netze über den Grenzen
// (oder ohne gültiges Dreieck) bekommen null: dort bleibt es beim vollen Schweißen.
export function schweissSperre(positionen: ArrayLike<number>, indizes: ArrayLike<number>): Uint8Array | null {
  try {
    const voll = aufbereitenMit(positionen, indizes, null);
    if (voll.ergebnis.aufbereitung.verschweisst === 0) return null;
    const sperre = getrenntHalten(indizes, positionen.length / 3, voll.ergebnis.netz, voll.ausNr, voll.ueberlagert!);
    if (!sperre) return null;
    const getrennt = aufbereitenMit(positionen, indizes, sperre).ergebnis;
    return kantenMaengel(getrennt.netz.indizes) > kantenMaengel(voll.ergebnis.netz.indizes) ? null : alsSperre(sperre, voll.ausNr);
  } catch (f) {
    if (f instanceof NetzFehler) return null;
    throw f;
  }
}

// Gruppen als 0/1 je Eingabepunkt: −1 bleibt 0 (verschweißen). Hat eine Lage keine normal geschweißten Punkte, wird
// ihre größte Gruppe zu 0; alle anderen Gruppenpunkte werden eigene Punkte (feiner getrennt legt nie eine Mehrfachkante
// an, kann aber eine offene Kante mehr lassen – mehr als eine schweißende Gruppe je Lage kennt der Raster-Weg nicht).
function alsSperre(gruppe: Int32Array, ausNr: Int32Array): Uint8Array {
  const n = gruppe.length, sperre = new Uint8Array(n), schweisst = new Map<number, number>(); // Lage → Gruppe mit 0
  for (let i = 0; i < n; i++) if (gruppe[i] < 0 && ausNr[i] >= 0) schweisst.set(ausNr[i], -1);
  const groesse = new Map<number, number>(); // Gruppe → Zahl ihrer Punkte
  for (let i = 0; i < n; i++) if (gruppe[i] >= 0 && ausNr[i] >= 0) groesse.set(gruppe[i], (groesse.get(gruppe[i]) ?? 0) + 1);
  for (let i = 0; i < n; i++) {
    if (gruppe[i] < 0 || ausNr[i] < 0) continue;
    const da = schweisst.get(ausNr[i]);
    if (da === undefined || (da >= 0 && groesse.get(gruppe[i])! > groesse.get(da)!)) schweisst.set(ausNr[i], gruppe[i]);
  }
  for (let i = 0; i < n; i++) if (gruppe[i] >= 0 && ausNr[i] >= 0 && schweisst.get(ausNr[i]) !== gruppe[i]) sperre[i] = 1;
  return sperre;
}

// Kanten mit nicht genau zwei Dreiecken (offen oder mehrfach)
function kantenMaengel(indizes: Uint32Array): number {
  const k = kantenTabelle(indizes);
  let z = 0;
  for (const h of k.belegt) if (k.anzahl[h] !== 2) z++;
  return z;
}

// Gruppen der Eingabepunkte (null: alle verschweißen) – je Eingabepunkt −1 = normal verschweißen, sonst die kleinste
// Nummer seiner Gruppe (eigene Nummer = eigener Punkt bzw. Vertreter). Nur Punkte, die nach dem vollen Schweißen
// Endpunkt einer Kante mit mehr als zwei Dreiecken sind, bekommen eine Gruppe:
// - Fächer in der Eingabe dicht: eigener Punkt – Schweißen gewinnt dort nichts und könnte nur Mehrfachkanten anlegen.
// - Fächer offen (Kopie neben einem Restloch): je Paar entschieden. Die Kopien einer Lage werden der Reihe nach
//   zusammengelegt, solange dabei keine zwei vollständigen Kanten (je zwei Dreiecke) aufeinanderfallen, kein offener
//   Rand auf eine in der Eingabe vollständige Kante fällt und kein Dreieck entartet. Früher galt hier „offen = immer
//   schweißen“ – an einem reparierten Körper mit Restlöchern kamen so aufgetrennte Kanten zurück. Nur offene Ränder
//   ohne vollständige Kante (Suppe, Nah-Schweißen dreier Platten) dürfen weiter zu mehr als zwei Dreiecken
//   zusammenfallen.
// Ausgenommen sind Punkte von Dreiecken, die beim vollen Schweißen doppelt oder gegensinnig doppelt werden, wenn ihr
// ganzes Teil (über gemeinsame Eingabepunkte zusammenhängend) so überlagert ist: Das ist eine doppelte Schale (eigene
// Indizes, gleiche Lage) oder ein gegensinnig doppelter Körper – er gehört verschweißt, damit das Duplikat wegfällt
// bzw. die Reparatur das Paar findet. Halb getrennt blieben dort sonst neue Mehrfachkanten zurück. Liegt dagegen nur
// ein Stück eines Teils auf einem anderen (zwei Körper, die sich flächig berühren, von „Netz reparieren“ entlang der
// Doppelwand aufgetrennt), gilt die Regel oben – sonst kamen am Spielkörper aus Probe 2 26 Mehrfachkanten zurück.
function getrenntHalten(indizes: ArrayLike<number>, n: number, geschweisst: NetzDaten, ausNr: Int32Array, ueberlagert: Uint8Array): Int32Array | null {
  const kg = kantenTabelle(geschweisst.indizes), punkte = geschweisst.positionen.length / 3;
  let mehr: Uint8Array | null = null;
  for (const h of kg.belegt)
    if (kg.anzahl[h] > 2) {
      mehr ??= new Uint8Array(punkte);
      mehr[kg.a[h]] = mehr[kg.b[h]] = 1;
    }
  if (!mehr) return null;
  // Eingabe-Topologie nach Punktnummern, nur gültige Dreiecke mit drei verschiedenen Nummern
  const ix: number[] = [], dNr: number[] = [];
  for (let d = 0; d + 2 < indizes.length; d += 3) {
    const a = indizes[d], b = indizes[d + 1], c = indizes[d + 2];
    if (![a, b, c].every((v) => Number.isInteger(v) && v >= 0 && v < n) || a === b || b === c || a === c) continue;
    ix.push(a, b, c);
    dNr.push(d / 3);
  }
  const ki = kantenTabelle(Uint32Array.from(ix));
  const offen = new Uint8Array(n), benutzt = new Uint8Array(n);
  for (const v of ix) benutzt[v] = 1;
  for (const h of ki.belegt) if (ki.anzahl[h] !== 2) offen[ki.a[h]] = offen[ki.b[h]] = 1;
  // Teile der Eingabe (über gemeinsame Punktnummern); ganz überlagert = jedes Dreieck des Teils liegt auf einem anderen
  const teil = new Int32Array(n);
  for (let i = 0; i < n; i++) teil[i] = i;
  const teilVon = (i: number): number => {
    while (teil[i] !== i) i = teil[i] = teil[teil[i]];
    return i;
  };
  for (let k = 0; k < ix.length; k += 3) {
    const a = teilVon(ix[k]), b = teilVon(ix[k + 1]), c = teilVon(ix[k + 2]);
    teil[b] = a;
    teil[teilVon(c)] = a;
  }
  // Überlagert zählt nur, wenn das Gegenstück zu einem anderen Teil gehört: Ein Lappen, der gegensinnig auf sich
  // selbst liegt (zwei Dreiecke, Fläche ohne Dicke), ist keine doppelte Schale – Schweißen gewinnt dort nichts.
  const lageSchluessel = (k: number) => [ausNr[ix[3 * k]], ausNr[ix[3 * k + 1]], ausNr[ix[3 * k + 2]]].sort((x, y) => x - y).join(",");
  const teilJeLage = new Map<string, number>(); // sortierte Ergebnis-Punkte → Teil (−1: mehrere Teile)
  for (let k = 0; k < dNr.length; k++) {
    if (!ueberlagert[dNr[k]]) continue;
    const s = lageSchluessel(k), tl = teilVon(ix[3 * k]), da = teilJeLage.get(s);
    teilJeLage.set(s, da === undefined || da === tl ? tl : -1);
  }
  const fremd = (k: number) => !!ueberlagert[dNr[k]] && teilJeLage.get(lageSchluessel(k)) === -1;
  const nichtGanz = new Uint8Array(n); // Wurzel eines Teils mit wenigstens einem nicht (fremd) überlagerten Dreieck
  for (let k = 0; k < dNr.length; k++) if (!fremd(k)) nichtGanz[teilVon(ix[3 * k])] = 1;
  const ausgenommen = new Uint8Array(n); // Punkt eines Dreiecks in einem ganz (fremd) überlagerten Teil
  for (let k = 0; k < dNr.length; k++)
    if (!nichtGanz[teilVon(ix[3 * k])]) ausgenommen[ix[3 * k]] = ausgenommen[ix[3 * k + 1]] = ausgenommen[ix[3 * k + 2]] = 1;
  // Art je Eingabepunkt: 0 frei (normal schweißen), 1 eigener Punkt, 2 je Paar entscheiden
  const art = new Uint8Array(n);
  let gruppe: Int32Array | null = null, strittig = false;
  for (let i = 0; i < n; i++)
    if (benutzt[i] && !ausgenommen[i] && ausNr[i] >= 0 && mehr[ausNr[i]]) {
      art[i] = offen[i] ? 2 : 1;
      if (art[i] === 2) strittig = true;
      else (gruppe ??= new Int32Array(n).fill(-1))[i] = i;
    }
  if (!strittig) return gruppe;
  gruppe ??= new Int32Array(n).fill(-1);
  // Lagen mit strittigen Punkten und ihre Eingabepunkte (in Eingabereihenfolge)
  const lagen = new Map<number, number[]>();
  for (let i = 0; i < n; i++) if (art[i] === 2) lagen.set(ausNr[i], []);
  for (let i = 0; i < n; i++) if (ausNr[i] >= 0) lagen.get(ausNr[i])?.push(i);
  // Vereinigungs-Suche über die Eingabepunkte; Wurzel = kleinste Nummer. Freie Punkte einer Lage sind von Anfang an
  // eine Gruppe (so schweißt sie aufbereitenMit ohnehin), freie Punkte anderer Lagen zählen als ihre volle Lage.
  const wurzel = new Int32Array(n);
  for (let i = 0; i < n; i++) wurzel[i] = i;
  const finden = (i: number): number => {
    while (wurzel[i] !== i) i = wurzel[i] = wurzel[wurzel[i]];
    return i;
  };
  const vertreterFrei = new Map<number, number>(); // Lage → erster freier Punkt
  for (let i = 0; i < n; i++)
    if (ausNr[i] >= 0 && art[i] === 0) {
      const v = vertreterFrei.get(ausNr[i]);
      if (v === undefined) vertreterFrei.set(ausNr[i], i);
      else wurzel[i] = v;
    }
  // Dreiecke je Eingabepunkt (CSR)
  const t = ix.length / 3, start = new Int32Array(n + 1), liste = new Int32Array(ix.length);
  for (const v of ix) start[v + 1]++;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const pos = start.slice(0, n);
  for (let d = 0; d < t; d++) for (let e = 0; e < 3; e++) liste[pos[ix[3 * d + e]]++] = d;
  const mitglieder = new Map<number, number[]>();
  const stempel = new Int32Array(t).fill(-1);
  let runde = 0;
  // Kanten einer Gruppe: Nachbar-Wurzel → Zahl der Dreiecke; dazu die Nachbarn, zu denen schon in der Eingabe eine
  // vollständige Kante (zwei Dreiecke an denselben Punktnummern) führt
  const kantenVon = (g: number): { zahl: Map<number, number>; voll: Set<number> } => {
    const zahl = new Map<number, number>(), voll = new Set<number>();
    runde++;
    for (const m of mitglieder.get(g)!)
      for (let k = start[m]; k < start[m + 1]; k++) {
        const d = liste[k];
        if (stempel[d] === runde) continue;
        stempel[d] = runde;
        for (let e = 0; e < 3; e++) {
          const v = ix[3 * d + e], r = finden(v);
          if (r === g) continue;
          zahl.set(r, (zahl.get(r) ?? 0) + 1);
          // nur Kanten, an denen ein Mitglied selbst beteiligt ist
          for (let f = 0; f < 3; f++) {
            const u = ix[3 * d + f];
            if (u === v || finden(u) !== g) continue;
            const h = ki.platz(u, v);
            if (h >= 0 && ki.anzahl[h] === 2) voll.add(r);
          }
        }
      }
    return { zahl, voll };
  };
  for (const glieder of lagen.values()) {
    const gruppen: number[] = []; // Wurzeln der Gruppen dieser Lage
    const frei = vertreterFrei.get(ausNr[glieder[0]]);
    if (frei !== undefined) {
      mitglieder.set(frei, glieder.filter((i) => art[i] === 0));
      gruppen.push(frei);
    }
    for (const i of glieder) {
      if (art[i] !== 2) continue;
      mitglieder.set(i, [i]);
      const ei = kantenVon(i);
      let ziel = -1;
      for (const g of gruppen) {
        if (ei.zahl.has(g)) continue; // gemeinsames Dreieck: entartete beim Schweißen
        const eg = kantenVon(g);
        let passt = true;
        // Abgelehnt wird, was zwei schon vollständige Kanten (je zwei Dreiecke) aufeinanderlegt – das sind aufgetrennte
        // Kanten – und ebenso ein offener Rand, der auf eine in der Eingabe vollständige Kante fiele (sonst entstünde
        // dort eine Kante mit drei Dreiecken, z. B. Kopie neben einem Restloch). Offene Ränder ohne vollständige Kante
        // (Dreieckssuppe, Nah-Schweißen dreier Platten) werden wie bisher verschweißt; die Reparatur paart solche
        // Kanten danach nach dem Winkel.
        for (const [r, z] of ei.zahl) {
          const zg = eg.zahl.get(r) ?? 0;
          if ((z >= 2 && zg >= 2) || (z + zg > 2 && (ei.voll.has(r) || eg.voll.has(r)))) {
            passt = false;
            break;
          }
        }
        if (passt) {
          ziel = g;
          break;
        }
      }
      if (ziel < 0) {
        gruppen.push(i);
        continue;
      }
      const neueWurzel = Math.min(ziel, i), alte = neueWurzel === ziel ? i : ziel;
      wurzel[alte] = neueWurzel;
      mitglieder.set(neueWurzel, [...mitglieder.get(alte)!, ...(mitglieder.get(neueWurzel) ?? [])]);
      mitglieder.delete(alte);
      gruppen[gruppen.indexOf(ziel)] = neueWurzel;
    }
    // Eintragen: die Gruppe mit den freien Punkten schweißt normal, die anderen über ihren Vertreter
    for (const i of glieder) {
      if (art[i] !== 2) continue;
      const r = finden(i);
      gruppe[i] = frei !== undefined && r === finden(frei) ? -1 : r;
    }
  }
  return gruppe;
}

// sperre: null = alle bitgleichen Punkte verschweißen, "keins" = keinen, sonst je Eingabepunkt die Gruppe aus
// getrenntHalten (−1 = normal verschweißen, eigene Nummer = eigener Punkt, kleinere Nummer = Punkt dieses Vertreters).
// ausNr: Eingabepunkt → Punkt im Ergebnis (−1: entfallen). ueberlagert (nur mit indizes): je Eingabedreieck 1 = es
// liegt verschweißt doppelt oder gegensinnig doppelt auf einem anderen.
function aufbereitenMit(positionen: ArrayLike<number>, indizes: ArrayLike<number> | undefined, sperre: Int32Array | "keins" | null): { ergebnis: { netz: NetzDaten; aufbereitung: Aufbereitung }; ausNr: Int32Array; ueberlagert: Uint8Array | null } {
  laengenPruefen(positionen, indizes);
  const n = positionen.length / 3;
  // 1. Punkte: bitgleiche zusammenlegen, nicht endliche markieren (−1)
  const karte = new Int32Array(n);
  const posBits = new Uint32Array(positionen.length); // neue Punkte als Bits (dicht, Länge 3 · neu)
  const tabelle = new Int32Array(zweierPotenz(2 * n)).fill(-1);
  const maske = tabelle.length - 1;
  let neu = 0, verschweisst = 0;
  for (let i = 0; i < n; i++) {
    const x = positionen[3 * i], y = positionen[3 * i + 1], z = positionen[3 * i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      karte[i] = -1;
      continue;
    }
    const bx = bits(x), by = bits(y), bz = bits(z);
    const g = sperre === "keins" ? i : sperre ? sperre[i] : -1;
    if (g >= 0 && g < i && karte[g] >= 0) {
      karte[i] = karte[g];
      verschweisst++;
      continue;
    }
    if (g >= 0) {
      posBits[3 * neu] = bx;
      posBits[3 * neu + 1] = by;
      posBits[3 * neu + 2] = bz;
      karte[i] = neu++;
      continue;
    }
    let h = mischen(bx, by, bz) & maske;
    for (;;) {
      const j = tabelle[h];
      if (j < 0) {
        tabelle[h] = neu;
        posBits[3 * neu] = bx;
        posBits[3 * neu + 1] = by;
        posBits[3 * neu + 2] = bz;
        karte[i] = neu++;
        break;
      }
      if (posBits[3 * j] === bx && posBits[3 * j + 1] === by && posBits[3 * j + 2] === bz) {
        karte[i] = j;
        verschweisst++;
        break;
      }
      h = (h + 1) & maske;
    }
  }
  // 2. Dreiecke: Index außerhalb, NaN-Punkt, degeneriert, doppelt; gegensinnige Paare zählen
  const t = indizes ? indizes.length / 3 : n / 3;
  const ix = new Uint32Array(3 * t);
  let behalten = 0, nichtEndlich = 0, indexFehler = 0, degeneriert = 0, doppelt = 0, gegensinnig = 0;
  const dTab = new Int32Array(zweierPotenz(2 * t)).fill(-1);
  const dMaske = dTab.length - 1;
  const ursprung = indizes ? new Int32Array(t) : null; // behaltenes Dreieck → Eingabedreieck
  const ueberlagert = indizes ? new Uint8Array(t) : null;
  const markieren = (d: number) => {
    if (!indizes || !ueberlagert) return;
    ueberlagert[d] = 1;
  };
  for (let d = 0; d < t; d++) {
    let a: number, b: number, c: number;
    if (indizes) {
      const ia = indizes[3 * d], ib = indizes[3 * d + 1], ic = indizes[3 * d + 2];
      if (!(ia < n && ib < n && ic < n && ia >= 0 && ib >= 0 && ic >= 0 && Number.isInteger(ia) && Number.isInteger(ib) && Number.isInteger(ic))) {
        indexFehler++;
        continue;
      }
      a = karte[ia];
      b = karte[ib];
      c = karte[ic];
    } else {
      a = karte[3 * d];
      b = karte[3 * d + 1];
      c = karte[3 * d + 2];
    }
    if (a < 0 || b < 0 || c < 0) {
      nichtEndlich++;
      continue;
    }
    if (a === b || b === c || a === c) {
      degeneriert++;
      continue;
    }
    // Schlüssel: sortiertes Tripel (die Windung vergleicht der Treffer unten)
    let s0 = a, s1 = b, s2 = c;
    if (s0 > s1) [s0, s1] = [s1, s0];
    if (s1 > s2) [s1, s2] = [s2, s1];
    if (s0 > s1) [s0, s1] = [s1, s0];
    // Je sortiertem Tripel höchstens zwei Einträge (eine je Windung): gleichsinnig → doppelt, sonst gegensinnig
    let h = mischen(s0, s1, s2) & dMaske;
    let gleich = false, gegen = false;
    for (;;) {
      const j = dTab[h];
      if (j < 0) break;
      const p = ix[3 * j], q = ix[3 * j + 1], r = ix[3 * j + 2];
      if (Math.min(p, q, r) === s0 && Math.max(p, q, r) === s2 && p + q + r - s0 - s2 === s1) {
        // gleiche Windung, wenn (a b c) eine zyklische Verschiebung von (p q r) ist
        if (ursprung) {
          markieren(d);
          markieren(ursprung[j]);
        }
        if ((a === p && b === q && c === r) || (a === q && b === r && c === p) || (a === r && b === p && c === q)) {
          gleich = true;
          break;
        }
        gegen = true;
      }
      h = (h + 1) & dMaske;
    }
    if (gleich) {
      doppelt++;
      continue;
    }
    if (gegen) gegensinnig++; // bleibt drin (innere Doppelfläche) – die Reparatur entfernt das Paar
    dTab[h] = behalten;
    if (ursprung) ursprung[behalten] = d;
    ix[3 * behalten] = a;
    ix[3 * behalten + 1] = b;
    ix[3 * behalten + 2] = c;
    behalten++;
  }
  if (behalten === 0) throw new NetzFehler("leer", t === 0 ? (inGefuehrt() ? tr("Das STL-Teil enthält keine Dreiecke") : WERKSTATT_TEXTE.keineDreiecke) : tr`Kein gültiges Dreieck übrig (${t} gelesen: ${degeneriert} entartet, ${nichtEndlich} mit ungültigen Zahlen, ${indexFehler} mit falschem Index)`, { reparierbar: false });
  // 3. Lose Punkte entfernen (Reihenfolge des ersten Auftretens in den Dreiecken)
  const neuNr = new Int32Array(neu).fill(-1);
  let m = 0;
  const indizesAus = new Uint32Array(3 * behalten);
  for (let i = 0; i < 3 * behalten; i++) {
    const v = ix[i];
    if (neuNr[v] < 0) neuNr[v] = m++;
    indizesAus[i] = neuNr[v];
  }
  const posAus = new Float32Array(3 * m);
  const posAusBits = new Uint32Array(posAus.buffer);
  for (let v = 0; v < neu; v++) {
    const w = neuNr[v];
    if (w < 0) continue;
    posAusBits[3 * w] = posBits[3 * v];
    posAusBits[3 * w + 1] = posBits[3 * v + 1];
    posAusBits[3 * w + 2] = posBits[3 * v + 2];
  }
  const ausNr = new Int32Array(n);
  for (let i = 0; i < n; i++) ausNr[i] = karte[i] < 0 ? -1 : neuNr[karte[i]];
  return {
    ergebnis: {
      netz: { positionen: posAus, indizes: indizesAus },
      aufbereitung: { verschweisst, nichtEndlich, indexFehler, degeneriert, doppelt, gegensinnig, losePunkte: neu - m },
    },
    ausNr,
    ueberlagert,
  };
}

// ── Kanten-Tabelle ────────────────────────────────────────────────────────────────────────────────────────
// Ungerichtete Kanten (a < b) mit Anzahl der Dreiecke, den ersten beiden Dreiecken und ob die beiden die Kante in
// derselben Richtung durchlaufen (= Windung uneinheitlich). Offene Adressierung, Belegung ≤ 50 %.
export interface KantenTabelle {
  a: Uint32Array;
  b: Uint32Array;
  t1: Int32Array; // erstes Dreieck
  t2: Int32Array; // zweites Dreieck (−1: keins)
  anzahl: Uint32Array;
  gleichsinnig: Uint8Array; // 1: t1 und t2 durchlaufen die Kante gleichsinnig
  vorwaerts: Uint8Array; // 1: t1 durchläuft die Kante a → b
  belegt: Uint32Array; // benutzte Plätze, in Reihenfolge des ersten Auftretens
  zahl: number; // Anzahl Kanten = belegt.length
  platz(a: number, b: number): number; // Platz der Kante {a, b} oder −1
}

export function kantenTabelle(indizes: Uint32Array): KantenTabelle {
  const t = indizes.length / 3;
  const groesse = zweierPotenz(3 * t + 16);
  const maske = groesse - 1;
  const A = new Uint32Array(groesse), B = new Uint32Array(groesse);
  const t1 = new Int32Array(groesse).fill(-1), t2 = new Int32Array(groesse).fill(-1);
  const anzahl = new Uint32Array(groesse);
  const gleich = new Uint8Array(groesse);
  const vorw = new Uint8Array(groesse); // Richtung von t1: 1 = a→b
  const belegt = new Uint32Array(3 * t);
  let zahl = 0;
  const suchen = (a: number, b: number) => {
    let h = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77)) & maske;
    while (anzahl[h] !== 0 && (A[h] !== a || B[h] !== b)) h = (h + 1) & maske;
    return h;
  };
  for (let d = 0; d < t; d++) {
    for (let e = 0; e < 3; e++) {
      const p = indizes[3 * d + e], q = indizes[3 * d + ((e + 1) % 3)];
      const a = p < q ? p : q, b = p < q ? q : p, vor = p < q ? 1 : 0;
      const h = suchen(a, b);
      if (anzahl[h] === 0) {
        A[h] = a;
        B[h] = b;
        t1[h] = d;
        vorw[h] = vor;
        belegt[zahl++] = h;
      } else if (anzahl[h] === 1) {
        t2[h] = d;
        if (vorw[h] === vor) gleich[h] = 1;
      }
      anzahl[h]++;
    }
  }
  return {
    a: A, b: B, t1, t2, anzahl, gleichsinnig: gleich, vorwaerts: vorw, belegt: belegt.subarray(0, zahl), zahl,
    platz: (a, b) => {
      const [x, y] = a < b ? [a, b] : [b, a];
      const h = suchen(x, y);
      return anzahl[h] ? h : -1;
    },
  };
}

// ── Maße ───────────────────────────────────────────────────────────────────────────────────────────────────
export function volumen(n: NetzDaten): number {
  const p = n.positionen, ix = n.indizes;
  let v = 0;
  for (let i = 0; i < ix.length; i += 3) {
    const a = 3 * ix[i], b = 3 * ix[i + 1], c = 3 * ix[i + 2];
    const ax = p[a], ay = p[a + 1], az = p[a + 2], bx = p[b], by = p[b + 1], bz = p[b + 2], cx = p[c], cy = p[c + 1], cz = p[c + 2];
    v += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

export function huelle(p: Float32Array): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let a = 0; a < 3; a++) {
      const x = p[i + a];
      if (x < min[a]) min[a] = x;
      if (x > max[a]) max[a] = x;
    }
  return { min, max };
}
export const diagonale = (h: { min: number[]; max: number[] }) => (Number.isFinite(h.min[0]) ? Math.hypot(h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]) : 0);

// Zusammenhangskomponenten über gemeinsame Punkte (Union-Find): Teil je Dreieck und Anzahl
export function teile(n: NetzDaten): { teil: Uint32Array; anzahl: number } {
  const punkte = n.positionen.length / 3;
  const eltern = new Int32Array(punkte);
  for (let i = 0; i < punkte; i++) eltern[i] = i;
  const wurzel = (x: number) => {
    while (eltern[x] !== x) x = eltern[x] = eltern[eltern[x]];
    return x;
  };
  const ix = n.indizes;
  for (let i = 0; i < ix.length; i += 3) {
    const a = wurzel(ix[i]), b = wurzel(ix[i + 1]), c = wurzel(ix[i + 2]);
    if (a !== b) eltern[b] = a;
    const a2 = wurzel(a);
    if (a2 !== c) eltern[c] = a2;
  }
  const nummer = new Int32Array(punkte).fill(-1);
  let anzahl = 0;
  const teil = new Uint32Array(ix.length / 3);
  for (let d = 0; d < teil.length; d++) {
    const w = wurzel(ix[3 * d]);
    if (nummer[w] < 0) nummer[w] = anzahl++;
    teil[d] = nummer[w];
  }
  return { teil, anzahl };
}

// Manifold-Prüfung und Maße. `geschlossen` heißt: jede Kante hat genau zwei Dreiecke, die sie gegenläufig
// durchlaufen – die Bedingung, unter der manifold-3d ein Netz annimmt.
export function pruefen(n: NetzDaten, kt: KantenTabelle = kantenTabelle(n.indizes)): NetzPruefung {
  let offen = 0, mehrfach = 0, falsch = 0;
  for (const h of kt.belegt) {
    const z = kt.anzahl[h];
    if (z === 1) offen++;
    else if (z > 2) mehrfach++;
    else if (kt.gleichsinnig[h]) falsch++;
  }
  const p = n.positionen, ix = n.indizes;
  let flaeche = 0, flach = 0;
  const hl = huelle(p);
  const eps = (1e-7 * diagonale(hl)) ** 2;
  for (let i = 0; i < ix.length; i += 3) {
    const a = 3 * ix[i], b = 3 * ix[i + 1], c = 3 * ix[i + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l2 = nx * nx + ny * ny + nz * nz;
    if (l2 <= eps) flach++;
    flaeche += Math.sqrt(l2) / 2;
  }
  return {
    punkte: p.length / 3,
    dreiecke: ix.length / 3,
    offeneKanten: offen,
    mehrfachKanten: mehrfach,
    falscheKanten: falsch,
    flach,
    teile: teile(n).anzahl,
    geschlossen: offen === 0 && mehrfach === 0 && falsch === 0,
    volumen: volumen(n),
    flaeche,
    min: hl.min,
    max: hl.max,
  };
}

// Kurztext für Meldungen: was an einem Netz nicht stimmt (leer, wenn geschlossen)
export function maengelText(p: Pick<NetzPruefung, "offeneKanten" | "mehrfachKanten" | "falscheKanten" | "geschlossen" | "volumen">): string {
  if (p.geschlossen) return p.volumen < 0 ? (inGefuehrt() ? tr("Flächen zeigen nach innen") : WERKSTATT_TEXTE.nachInnen) : "";
  const z = (n: number, eins: string, viele: string) => (n ? `${n.toLocaleString(gebiet())} ${n === 1 ? eins : viele}` : null);
  return [z(p.offeneKanten, tr("offene Kante"), tr("offene Kanten")), z(p.mehrfachKanten, tr("Kante mit mehr als zwei Flächen"), tr("Kanten mit mehr als zwei Flächen")), inGefuehrt() ? z(p.falscheKanten, tr("Kante mit gegeneinander zeigenden Flächen"), tr("Kanten mit gegeneinander zeigenden Flächen")) : z(p.falscheKanten, ...WERKSTATT_TEXTE.verdreht)]
    .filter(Boolean)
    .join(", ");
}

// ── Transformieren ────────────────────────────────────────────────────────────────────────────────────────
// Matrix spaltenweise (three.js). Gespiegelt (det < 0): Windung drehen, sonst zeigte das Netz nach innen
// (wie Blender). Rechnet in double, speichert Float32.
export function transformieren(n: NetzDaten, m: readonly number[]): NetzDaten {
  const p = n.positionen;
  const q = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    q[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    q[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    q[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  let ix = n.indizes;
  if (det < 0) {
    ix = new Uint32Array(ix);
    for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
  }
  return { positionen: q, indizes: ix };
}

export const istEinheit = (m: readonly number[] | undefined) => !m || m.every((x, i) => x === (i % 5 === 0 ? 1 : 0));
