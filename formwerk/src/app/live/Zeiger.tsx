// Der Agenten-Zeiger: eine SVG-Überlagerung über dem ganzen Fenster, `pointer-events: none` – violetter Pfeil mit
// Namensschild („Claude“), Klickwellen, die Trefferzeile der Suche und die Zahlen, die in die Felder getippt werden.
// Farben nur aus Tokens (--agent*, tokens.css), damit sie in jeder Farbwelt stimmen; Bildschirmaufnahmen zeigen ihn mit.
import { liveLaeuft } from "../../fern/live.ts";
import { zeigerLeuchten, zeigerPos, zeigerTippen, zeigerTreffer, zeigerWellen } from "./buehne.ts";
import { tr } from "../../sprache/sprache.ts";

export function AgentZeiger() {
  const z = zeigerPos.value;
  const tippen = Object.entries(zeigerTippen.value);
  const treffer = zeigerTreffer.value;
  const name = liveLaeuft.value?.client ?? tr("Claude");
  return (
    <svg class="agent-ebene" aria-hidden="true" data-testid="agent-ebene" data-getippt={tippen.filter(([, t]) => !t.suche).map(([, t]) => t.text).join(" ")}>
      {zeigerLeuchten.value.map((r, i) => (
        <rect key={i} class="agent-rahmen" x={r.x - 3} y={r.y - 3} width={r.b + 6} height={r.h + 6} rx="6" />
      ))}
      {tippen.map(([k, t]) => (
        <g key={k} class={`agent-tippen${t.suche ? " suche" : ""}`} data-testid={t.suche ? "agent-suche-text" : "agent-tippen"} data-feld={t.suche ? undefined : k}>
          <rect x={t.ziel.x} y={t.ziel.y} width={Math.max(t.ziel.b, 60)} height={t.ziel.h} rx="4" />
          <text x={t.ziel.x + 8} y={t.ziel.y + t.ziel.h / 2} dominant-baseline="central">
            {t.text}
            <tspan class="agent-cursor">▏</tspan>
          </text>
        </g>
      ))}
      {treffer && (
        <g class="agent-treffer" data-testid="agent-treffer">
          <rect x={treffer.ziel.x} y={treffer.ziel.y + treffer.ziel.h + 4} width={Math.max(treffer.ziel.b, 160)} height="26" rx="5" />
          <text x={treffer.ziel.x + 10} y={treffer.ziel.y + treffer.ziel.h + 4 + 13} dominant-baseline="central">
            {treffer.text}
          </text>
        </g>
      )}
      {zeigerWellen.value.map((w) => (
        <circle key={w.nr} class="agent-welle" cx={w.x} cy={w.y} r="6" />
      ))}
      <g class={`agent-zeiger${z.sichtbar ? " sichtbar" : ""}`} data-testid="agent-zeiger" data-x={Math.round(z.x)} data-y={Math.round(z.y)} style={{ transform: `translate(${z.x}px, ${z.y}px)`, transition: z.ms > 0 ? `transform ${z.ms}ms cubic-bezier(.4,0,.2,1), opacity .2s` : tr("opacity .2s") }}>
        <path class="agent-pfeil" d="M0 0 L0 17 L4.6 13 L7.6 20 L10.4 18.8 L7.4 12 L13 12 Z" />
        <g transform="translate(13 19)">
          <rect class="agent-schild" width={Math.max(46, name.length * 7 + 16)} height="18" rx="9" />
          <text class="agent-name" x="8" y="9" dominant-baseline="central">
            {name}
          </text>
        </g>
        {z.text && (
          <text class="agent-befehl" x="14" y="47" data-testid="agent-befehl">
            {z.text}
          </text>
        )}
      </g>
    </svg>
  );
}
