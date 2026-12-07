// Lineal oben (18 px) und links (22 px) über der Ansicht: Marken aus dem Signal `lineal` (die Ansicht
// rechnet sie in lineal.ts, nur bei Kamera- oder Größenänderung), Zahlen in cm, die Ecke zeigt „cm“. Der Zeiger
// erscheint als Marke auf beiden Linealen. Ein- und ausblenden über Ansicht → Lineal (Einstellung linealZeigen).

import type { RefObject } from "preact";
import { ACHSEN_NAMEN, LINEAL_LINKS, LINEAL_OBEN, type LinealSeite } from "../ansicht/lineal.ts";
import { zeiger } from "../ansicht/bindung2.ts";
import { lineal } from "../hilfen.ts";
import { tr } from "../../sprache/sprache.ts";

function Seite({ s, art, zeigerPos }: { s: LinealSeite; art: "oben" | "links"; zeigerPos: number | null }) {
  const lage = (pos: number) => (art === "oben" ? { left: `${pos}px` } : { top: `${pos}px` });
  return (
    <div class={`lineal-${art}`} data-testid={`lineal-${art}`} data-achse={ACHSEN_NAMEN[s.achse]} title={tr`${ACHSEN_NAMEN[s.achse]} in cm`}>
      {s.marken.map((m) => (
        <span key={m.v} class={`l-marke${m.text !== undefined ? " zahl" : ""}`} style={lage(m.pos)} data-v={m.v} data-pos={m.pos.toFixed(2)}>
          {m.text !== undefined && <span class="l-text">{m.text}</span>}
        </span>
      ))}
      {zeigerPos !== null && <span class="l-zeiger" style={lage(zeigerPos)} />}
    </div>
  );
}

export function Lineal({ ansicht }: { ansicht: RefObject<HTMLElement | null> }) {
  const l = lineal.value;
  const z = zeiger.value;
  if (!l || (!l.oben && !l.links)) return null;
  const r = z ? ansicht.current?.getBoundingClientRect() : undefined;
  const zx = z && r ? z.x - r.left : null;
  const zy = z && r ? z.y - r.top : null;
  return (
    <div class="lineal" aria-hidden="true" style={{ "--lineal-oben": `${LINEAL_OBEN}px`, "--lineal-links": `${LINEAL_LINKS}px` }}>
      {l.oben && <Seite s={l.oben} art="oben" zeigerPos={zx !== null && zx >= LINEAL_LINKS ? zx : null} />}
      {l.links && <Seite s={l.links} art="links" zeigerPos={zy !== null && zy >= LINEAL_OBEN ? zy : null} />}
      <span class="lineal-ecke">cm</span>
    </div>
  );
}
