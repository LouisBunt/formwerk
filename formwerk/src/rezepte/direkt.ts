// Direkt bearbeitet: Bearbeitet der Nutzer ein Rezept-Teil mit einem Befehl so, dass es flach würde
// (Push/Pull, Fase von Hand …), fragt die Leiste VOR dem Übernehmen: „‚Halter‘ ist ein Rezept-Teil – als Schritt ins Rezept
// übernehmen?“ [Ja] [Nein – Rezept lösen].
//   Ja:   der Befehl wird als Schritt ans Rezept gehängt (seine Antworten, Tags als Rollen/Abfragen), das Rezept spielt
//         neu ab – EIN Schritt „Rezept ‚Halter‘: + Fase“. Lässt sich ein Bezug nicht eindeutig umwandeln, gibt es nur noch
//         Nein (die Leiste sagt warum); scheitert das Abspielen, bleibt alles beim Alten und die Meldung sagt warum.
//   Nein: wie bei jedem Erzeuger flach, Hinweis „Rezept gelöst – die Änderung ist nicht im Rezept“.
// Ohne Befehl (Gizmo ziehen, Verschieben, Drehen) und bei internen Befehlen wird nichts gefragt: die Lage ändert das Rezept nie.
// Das Abspielen startet eigene Befehle und läuft darum NACH dem Befehl (UebernahmeInfo.nachBefehl).

import { aktiv, type Antwort, meldung, type Punkt, uebernahmeHakenSetzen, type UebernahmeInfo, type UebernahmeEntscheid } from "../befehle/rahmen.ts";
import { alsFernFehler, nutzerKontext, rezeptGeflacht, schrittAnhaengen, schrittVorbereiten, type SchrittAnhaengen } from "../fern/methoden-rezept.ts";
import type { SkriptAntwort } from "../fern/protokoll.ts";
import { fehlerBild } from "../fern/verteiler.ts";
import { tr } from "../sprache/sprache.ts";

// Die Antworten, die der Nutzer dem Befehl gab, in der Form der Fernsteuerung (SkriptAntwort) – gleiche Wirkung beim Abspielen
const punktAlsSkript = (p: Punkt): SkriptAntwort => ({ punkt: p.p, ...(p.objekt !== undefined && { objekt: p.objekt }), ...(p.tag !== undefined && { tag: p.tag }), ...(p.normale !== undefined && { normale: p.normale }), ...(p.fang !== undefined && { fang: p.fang }) });
// Ein Strich (Trimmen per Ziehen) wird zu den Klicks, die der Befehl dafür nennt – gleiche Geometrie beim Abspielen
export const antwortenAlsSkript = (liste: readonly Antwort[]): SkriptAntwort[] =>
  liste.flatMap((a) => (a.art === "strich" ? (a.klicks ?? []).map(punktAlsSkript) : [antwortAlsSkript(a)].filter((x): x is SkriptAntwort => x !== null)));
export function antwortAlsSkript(a: Antwort): SkriptAntwort | null {
  switch (a.art) {
    case "punkt":
      return punktAlsSkript(a.punkt);
    case "strich":
      return null; // mehrere Klicks: antwortenAlsSkript
    case "werte":
      return { werte: [...a.werte] };
    case "fertig":
      return { fertig: true };
    case "achse":
      return { achse: a.achse };
    case "wahl":
      return { wahl: a.wert, ...(a.gruppe !== undefined && { gruppe: a.gruppe }) };
    case "feld":
      return { feld: a.feld, wert: a.wert };
    case "text":
      return { text: a.text };
  }
}

function schrittAus(i: UebernahmeInfo, teile: SchrittAnhaengen["teile"]): SchrittAnhaengen {
  const a = i.startAuswahl;
  return {
    befehl: i.befehl.id,
    antworten: antwortenAlsSkript(i.antworten),
    ...(a.objekte.length || a.teile.length ? { auswahl: { ...(a.objekte.length && { objekte: [...a.objekte] }), ...(a.teile.length && { teile: a.teile.map((t) => ({ objekt: t.objekt, art: t.art, tag: t.tag })) }) } } : {}),
    teile,
  };
}

const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function anhaengen(i: UebernahmeInfo, teile: SchrittAnhaengen["teile"]): Promise<void> {
  for (let n = 0; aktiv.peek() && n < 200; n++) await schlaf(15); // der Befehl muss zu Ende sein
  try {
    const r = await schrittAnhaengen(schrittAus(i, teile), nutzerKontext(), { vomNutzer: true, herkunft: { quelle: "nutzer" } });
    const w = r.ergebnis.warnungen ?? [];
    meldung.value = { text: tr`Rezept ‚${r.rezept.name}‘: + ${i.befehl.name}${w.length ? ` · ${w[0]}` : ""}`, art: "info" };
  } catch (e) {
    const f = fehlerBild(alsFernFehler(e));
    meldung.value = { text: tr`Nicht ins Rezept übernommen – das Teil bleibt, wie es war: ${f.text}`, art: "fehler" };
  }
}

async function entscheiden(i: UebernahmeInfo, flach: SchrittAnhaengen["teile"]): Promise<UebernahmeEntscheid> {
  let grund: string | null = null;
  try {
    await schrittVorbereiten(schrittAus(i, flach));
  } catch (e) {
    grund = fehlerBild(alsFernFehler(e)).text;
  }
  const namen = flach.map((o) => `„${o.name}“`).join(", ");
  let abgelehnt: string | undefined;
  for (;;) {
    const a = await i.frage({
      hinweis: tr`${namen} ist ein Rezept-Teil – als Schritt ins Rezept übernehmen?`,
      punkt: false,
      felder: [],
      fertigErlaubt: false,
      wahl: [
        { wert: "ja", name: tr("Ja – ins Rezept"), taste: "j", hinweis: grund ?? tr("Der Schritt kommt ans Rezept, alle Teile spielen neu ab"), ...(grund !== null && { gesperrt: true }) },
        { wert: "nein", name: tr("Nein – Rezept lösen"), taste: "n", hinweis: tr("Das Teil wird flach; das Rezept bleibt im Projekt") },
      ],
      info: grund ? [{ name: tr("Ins Rezept geht nicht"), wert: grund }] : [{ wert: tr("Ja: dein Schritt wird Teil des Rezepts. Nein: nur dieses Teil wird flach.") }],
      ...(abgelehnt && { abgelehnt: { grund: abgelehnt } }),
    });
    if (a.art !== "wahl") continue;
    if (a.wert === "ja") {
      if (grund) {
        abgelehnt = grund;
        continue;
      }
      i.nachBefehl(() => void setTimeout(() => void anhaengen(i, flach), 0));
      return "verwerfen";
    }
    if (a.wert === "nein") {
      i.nachBefehl(() => {
        meldung.value = { text: tr`Rezept gelöst – die Änderung ist nicht im Rezept (${namen} ist jetzt flach)`, art: "info" };
      });
      return "uebernehmen";
    }
  }
}

export function rezeptDirektEinrichten(): void {
  uebernahmeHakenSetzen((i) => {
    const flach = rezeptGeflacht(i.vorher.szene, i.neu.szene);
    return flach.length ? entscheiden(i, flach) : null;
  });
}
export const rezeptDirektAus = (): void => uebernahmeHakenSetzen(null);
