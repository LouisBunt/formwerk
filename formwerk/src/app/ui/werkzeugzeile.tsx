// Gemeinsame Bausteine für Werkzeug-Listen der Anordnungen (F14): welche Werkzeuge zur Auswahl passen (Band der Werkstatt,
// Werkzeugleiste der Werkbank) und die Werkzeugzeile mit Symbol, Name und Taste. Werkzeug-Klick = nutzerStarten wie überall.

import { aktiv } from "../../befehle/rahmen.ts";
import { type Befehl, alleBefehle } from "../../befehle/register.ts";
import { auswahlLage, passendeWerkzeuge } from "../../befehle/kontext.ts";
import { nutzerStarten } from "../tastatur.ts";
import { zustand } from "../zustand.ts";
import { tasteFuer } from "./Befehlssuche.tsx";
import { useFlaechenArt } from "./Kopf.tsx";

export const istGebaut = (b: Befehl) => !!(b.ausfuehren || b.direkt);

// Welche Werkzeuge passen zur Auswahl (null = nichts gewählt: nichts wird hervorgehoben oder gedämpft)
export function usePassend(): ReadonlySet<string> | null {
  const z = zustand.value;
  const art = useFlaechenArt(z);
  const l = auswahlLage(z, art);
  if (l.lage === "leer") return null;
  return new Set(passendeWerkzeuge(l.lage, alleBefehle()).map((b) => b.id));
}

export const werkzeugTitel = (b: Befehl) => {
  const taste = tasteFuer(b.id);
  return `${b.name}${taste ? ` (${taste})` : ""} – ${b.beschreibung}${istGebaut(b) ? "" : " · kommt bald"}`;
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

// Eine Zeile der Geführt-Liste (F14 §3.6): Symbol in einer Kachel, der Alltagsname fett, darunter „Name · Taste“
export function AlltagZeile({ b, testid }: { b: Befehl; testid: string }) {
  const laufend = aktiv.value?.id === b.id;
  const taste = tasteFuer(b.id);
  const alltag = b.alltag ?? b.name;
  const unter = [alltag === b.name ? "" : b.name, taste].filter(Boolean).join(" · ");
  return (
    <button class={`at-zeile${laufend ? " an" : ""}${istGebaut(b) ? "" : " bald"}`} data-testid={testid} data-befehl={b.id} title={werkzeugTitel(b)} aria-label={alltag} onClick={() => void nutzerStarten(b.id)}>
      <span class="at-symbol">{b.symbol}</span>
      <span class="at-text">
        <span class="at-alltag">{alltag}</span>
        {unter && <span class="at-unter">{unter}</span>}
      </span>
    </button>
  );
}
