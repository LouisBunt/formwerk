// Punktmaß folgt der Form (1.1, Rest aus F11 K2): Ein Maß zwischen zwei Punkten (Umschalt+M bzw. „a = als Maß behalten“
// beim Messen) hing bisher an festen Körperkoordinaten – nach Push/Pull zeigte es auf die alte Ecke. Jetzt merkt sich
// jeder Punkt, woran er gefangen wurde (Anker aus der Kern-Info, körperlokal):
//
// | Punkt                 | Anker                                  | jetzt                                              |
// |-----------------------|----------------------------------------|----------------------------------------------------|
// | Ecke                  | die Kanten mit diesem Endpunkt         | der Endpunkt, an dem alle (sonst wenigs-           |
// |                       | (gerade, rund, Ellipse, Spline; auch   | tens zwei) enden; passen mehrere gleich            |
// |                       | ein geschlossener Kreis mit seinem     | gut (nur noch eine Kante): nur der an der          |
// |                       | Punkt, z. B. an der Naht), höchstens   | letzten Lage – sonst Bezug verloren                |
// |                       | ANKER_KANTEN_MAX                       |                                                    |
// | Zentrum (Kreiskante)  | die Kreiskante                         | ihre Kreismitte                                    |
// | Mitte (gerade Kante)  | die Kante                              | ihre Mitte                                         |
//
// Die Kanten-Tags folgen über die Historien (merkmale.ts masseNachfuehren), wie bei Maßen auf Flächen. Teilt sich eine
// Ecken-Kante, geht sie mit dem Stück weiter, das ihren Tag behielt. Bezug verloren (`verloren`) ist er, wenn keine Kante
// bleibt oder eine Ecken-Kante ganz wegfällt (Rundung, Fase) und höchstens eine bleibt – das Maß bleibt an der letzten
// bekannten Stelle und sagt es (Etikett „⚠“, Panel Messen, Meldung beim Schritt). Ob die übrigen Kanten sich noch in der
// Ecke treffen, zeigt erst die neue Form (ankerPunkt; sonst ⚠ ohne Meldung). Ein Punkt ohne passende Kante (Raster,
// Fläche) hat keinen Anker und bleibt wie bisher fest am Körper.

import type { Handle, Info, KantenTyp, Tag, Vec3 } from "../kern2/protokoll.ts";
import { laenge, minus } from "./mathe.ts";

export type AnkerArt = "ecke" | "zentrum" | "mitte";
export interface PunktAnker {
  art: AnkerArt;
  kanten: Tag[];
}
const TOL = 1e-5; // mm, körperlokal (Info und Fangpunkt sind auf ~1e-9 genau)
const nah = (a: Vec3, b: Vec3, t = TOL) => laenge(minus(a, b)) <= t * Math.max(1, laenge(a) / 1000);
// Höchstens so viele Kanten je Anker; das Schema (daten/schema.ts, Maß-Ziel `anker.kanten`) nimmt dieselbe Grenze – sonst
// ließe sich das Projekt nicht mehr speichern. Zwei Kanten bestimmen eine Ecke schon; mehr hat eine Spitze aus vielen
// Flächen (Kegel aus einem Netz, Pyramide aus STEP).
export const ANKER_KANTEN_MAX = 16;
const ECK_KANTEN: ReadonlySet<KantenTyp> = new Set(["linie", "kreis", "ellipse", "bspline"]);

// Anker eines körperlokalen Punkts aus der Info; null, wenn keine Kante dazu passt
export function ankerVon(info: Info, p: Vec3): PunktAnker | null {
  const ecke = info.kanten.filter((k) => ECK_KANTEN.has(k.typ) && (nah(k.a, p) || nah(k.b, p)));
  if (ecke.length) return { art: "ecke", kanten: ecke.map((k) => k.tag).sort((x, y) => x - y).slice(0, ANKER_KANTEN_MAX) };
  const zentrum = info.kanten.find((k) => k.typ === "kreis" && k.kreis && nah(k.kreis.mitte, p));
  if (zentrum) return { art: "zentrum", kanten: [zentrum.tag] };
  const mitte = info.kanten.find((k) => k.typ === "linie" && nah(k.mitte, p));
  if (mitte) return { art: "mitte", kanten: [mitte.tag] };
  return null;
}

// Wo liegt der Anker jetzt (körperlokal)? `zuletzt` (die letzte bekannte Lage) entscheidet, wenn zwei Enden passen.
// null: Kanten fehlen, treffen sich nicht mehr in einem Punkt oder lassen offen, welches Ende gemeint ist – Bezug verloren.
export function ankerPunkt(info: Info, anker: PunktAnker, zuletzt: Vec3): Vec3 | null {
  const kanten = anker.kanten.map((t) => info.kanten.find((k) => k.tag === t));
  if (!kanten.length || kanten.some((k) => !k)) return null;
  if (anker.art === "zentrum") return kanten[0]!.kreis?.mitte ?? null;
  if (anker.art === "mitte") return kanten[0]!.typ === "linie" ? kanten[0]!.mitte : null;
  // Ecke: der Endpunkt, an dem die meisten Anker-Kanten enden (ein geschlossener Kreis hat nur einen) – alle, oder
  // wenigstens zwei: Nimmt eine Änderung eine Kante nicht mit (der Desktop-Kern vereint nach einer Rundung die Flächen
  // eines Push/Pull nicht, die alte Kante bleibt als Naht stehen), treffen sich die übrigen weiter in der Ecke.
  const punkte: Vec3[] = [];
  for (const k of kanten) for (const q of nah(k!.a, k!.b, 1e-6) ? [k!.a] : [k!.a, k!.b]) if (!punkte.some((x) => nah(x, q, 1e-6))) punkte.push(q);
  const zahl = (q: Vec3) => kanten.filter((k) => nah(k!.a, q, 1e-6) || nah(k!.b, q, 1e-6)).length;
  const meiste = Math.max(...punkte.map(zahl));
  if (meiste < Math.min(2, kanten.length)) return null;
  const kandidaten = punkte.filter((q) => zahl(q) === meiste);
  if (kandidaten.length === 1) return kandidaten[0]!;
  // Mehrere Enden passen gleich gut (nur noch eine Kante, oder die Kanten teilen beide Enden): eindeutig nur das, das noch
  // an der letzten Lage liegt. Hat sich die Kante geändert (Naht nach Push/Pull, Rundung an zwei von drei Kanten), ist
  // nicht zu sagen, welches Ende die Ecke war – lieber verloren als still das falsche (früher: das nähere Ende).
  const da = kandidaten.filter((q) => nah(q, zuletzt));
  return da.length === 1 ? da[0]! : null;
}

// Anker durch eine Tag-Karte (alt → neu) tragen: eindeutig abgebildete Kanten bleiben. Eine geteilte Ecken-Kante geht mit
// dem Stück weiter, das ihren Tag behielt (ob es an der Ecke endet, zeigt ankerPunkt); ohne ein solches Stück – und bei
// Zentrum und Mitte immer (die Mitte eines Stücks ist nicht die der Kante) – fällt sie heraus. null: Bezug verloren –
// keine Kante übrig, oder (Ecke) eine Kante ist ganz weg und höchstens eine bleibt: dann ist die Ecke selbst weg gerundet
// oder gefast, und die verkürzte letzte Kante endet nicht mehr an ihr. Zentrum und Mitte haben genau eine Kante.
export function ankerNachfuehren(anker: PunktAnker, karte: ReadonlyMap<Tag, Tag[]>): PunktAnker | null {
  let weg = false;
  const kanten = [
    ...new Set(
      anker.kanten.flatMap((t) => {
        const neu = karte.get(t) ?? [t];
        if (!neu.length) weg = true;
        return neu.length === 1 ? [neu[0]!] : anker.art === "ecke" && neu.includes(t) ? [t] : [];
      }),
    ),
  ];
  if (!kanten.length || (weg && anker.art === "ecke" && kanten.length < 2)) return null;
  return { art: anker.art, kanten };
}

// Info eines Handles sofort, falls schon geholt (die Oberfläche setzt den Zwischenspeicher aus app/infos.ts ein): damit
// merkt sich ein Punktmaß beim Nachführen die letzte Lage, bevor sich die Form ändert. Ohne: die gespeicherte Lage.
let infoSofort: (h: Handle) => Info | undefined = () => undefined;
export function infoSofortSetzen(f: ((h: Handle) => Info | undefined) | null): void {
  infoSofort = f ?? (() => undefined);
}
export const infoJetzt = (h: Handle): Info | undefined => infoSofort(h);
