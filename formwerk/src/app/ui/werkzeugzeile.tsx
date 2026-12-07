// Gemeinsame Bausteine für Werkzeug-Listen der Anordnungen: welche Werkzeuge zur Auswahl passen (Band der Werkstatt,
// Werkzeugleiste der Werkbank) und die Werkzeugzeile mit Symbol, Name und Taste. Werkzeug-Klick = nutzerStarten wie überall.

import { aktiv } from "../../befehle/rahmen.ts";
import { type Befehl, alleBefehle, beschreibungIn } from "../../befehle/register.ts";
import { auswahlLage, passendeWerkzeuge } from "../../befehle/kontext.ts";
import { nutzerStarten } from "../tastatur.ts";
import { anordnungAktiv } from "./anordnung.ts";
import type { Anordnung } from "./leisten.ts";
import { zustand } from "../zustand.ts";
import { fachwoerterIn } from "../../befehle/woerter.ts";
import { tasteFuer } from "./Befehlssuche.tsx";
import { useFlaechenArt } from "./Kopf.tsx";
import { tr } from "../../sprache/sprache.ts";

export const istGebaut = (b: Befehl) => !!(b.ausfuehren || b.direkt);

// Welche Werkzeuge passen zur Auswahl (null = nichts gewählt: nichts wird hervorgehoben oder gedämpft)
export function usePassend(): ReadonlySet<string> | null {
  const z = zustand.value;
  const art = useFlaechenArt(z);
  const l = auswahlLage(z, art);
  if (l.lage === "leer") return null;
  return new Set(passendeWerkzeuge(l.lage, alleBefehle(), anordnungAktiv.value).map((b) => b.id));
}

// Tooltip einer Werkzeugzeile; `anordnung` wählt die Beschreibung („Geführt“ in Alltagssprache, register.ts beschreibungIn)
export const werkzeugTitel = (b: Befehl, anordnung?: Anordnung) => {
  const taste = tasteFuer(b.id);
  return `${b.name}${taste ? ` (${taste})` : ""} – ${beschreibungIn(b, anordnung)}${istGebaut(b) ? "" : tr(" · kommt bald")}`;
};

// Eine Zeile der Werkbank-Gruppe: Symbol · Name · Taste
export function WerkzeugZeile({ b, passend, testid }: { b: Befehl; passend: ReadonlySet<string> | null; testid: string }) {
  const laufend = aktiv.value?.id === b.id;
  const taste = tasteFuer(b.id);
  return (
    <button
      class={`wz-zeile${laufend ? " an" : ""}${istGebaut(b) ? "" : " bald"}${passend && !passend.has(b.id) ? " gedaempft" : ""}${passend?.has(b.id) ? " passt" : ""}`}
      data-testid={testid}
      data-befehl={b.id}
      title={werkzeugTitel(b)}
      aria-label={b.name}
      onClick={() => void nutzerStarten(b.id)}
    >
      <span class="wz-symbol">{b.symbol}</span>
      <span class="wz-name">{b.name}</span>
      {taste && <span class="wz-taste">{taste}</span>}
    </button>
  );
}

// Eine Zeile der Geführt-Liste: Symbol in einer Kachel, der Alltagsname fett, darunter „Name · Taste“
export function AlltagZeile({ b, testid }: { b: Befehl; testid: string }) {
  const laufend = aktiv.value?.id === b.id;
  const taste = tasteFuer(b.id);
  const alltag = b.alltag ?? b.name;
  // Der Name des Werkzeugs steht klein unter dem Alltagsnamen, solange er ein Wort ist, das man kennen lernen darf
  // („Rundung“); trägt er ein Fachwort, bleibt nur die Taste – der Alltagsname sagt schon, was die Zeile tut
  const zeigName = alltag !== b.name && fachwoerterIn(b.name).length === 0;
  const unter = [zeigName ? b.name : "", taste].filter(Boolean).join(" · ");
  const titel = zeigName ? werkzeugTitel(b, "gefuehrt") : werkzeugTitel({ ...b, name: alltag }, "gefuehrt");
  return (
    <button class={`at-zeile${laufend ? " an" : ""}${istGebaut(b) ? "" : " bald"}`} data-testid={testid} data-befehl={b.id} title={titel} aria-label={alltag} onClick={() => void nutzerStarten(b.id)}>
      <span class="at-symbol">{b.symbol}</span>
      <span class="at-text">
        <span class="at-alltag">{alltag}</span>
        {unter && <span class="at-unter">{unter}</span>}
      </span>
    </button>
  );
}
