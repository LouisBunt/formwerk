// Werkzeug-Reiter und Menüband der Werkstatt. Reiter und Gruppen kommen aus dem Katalog
// (leisten.ts REITER → reiterInhalt), nicht aus einer eigenen Liste: Werkzeug-Klick = nutzerStarten wie überall.
// Kontext: Passt die Auswahl zu Werkzeugen (befehle/kontext.ts), sind genau diese im Band hell und die übrigen
// gedämpft (weiter klickbar); Reiter mit Treffern tragen einen Punkt. Ohne Auswahl wird nichts gedämpft.
// Rechts im Band: Name und Beschreibung des laufenden oder überfahrenen Werkzeugs, bei Ablehnung der Grund.

import { signal } from "@preact/signals";
import { aktiv, anforderung } from "../../befehle/rahmen.ts";
import { type Befehl, alleBefehle, befehl } from "../../befehle/register.ts";
import { nutzerStarten } from "../tastatur.ts";
import { type AuswahlModus, auswahlModus } from "../zustand.ts";
import { anordnungAktiv, reiterAktiv, reiterSetzen } from "./anordnung.ts";
import { tasteFuer } from "./Befehlssuche.tsx";
import { REITER, reiterInhalt } from "./leisten.ts";
import { istGebaut, usePassend } from "./werkzeugzeile.tsx";
import { tr } from "../../sprache/sprache.ts";

const ueber = signal<string | null>(null); // überfahrenes Werkzeug (Id)

const MODI: [AuswahlModus, string, string][] = [
  ["koerper", tr("Körper"), "1"],
  ["flaeche", tr("Fläche"), "2"],
  ["kante", tr("Kante"), "3"],
  ["kurve", tr("Kurve"), "4"],
];

export function Reiter() {
  const aktuell = reiterAktiv.value;
  const passend = usePassend();
  const alle = alleBefehle();
  return (
    <nav class="w-reiter" role="tablist" aria-label={tr("Werkzeuge")} data-testid="werkzeug-reiter">
      {REITER.map((r) => {
        const treffer = passend ? reiterInhalt(r, alle, anordnungAktiv.value).some((a) => a.befehle.some((b) => passend.has(b.id))) : false;
        return (
          <button key={r.id} role="tab" aria-selected={r.id === aktuell} class={`w-reiter-knopf${r.id === aktuell ? " an" : ""}`} data-testid={`werkzeug-reiter-${r.id}`} onClick={() => reiterSetzen(r.id)}>
            {r.name}
            {treffer && r.id !== aktuell && <span class="w-reiter-punkt" title={tr("Passt zur Auswahl")} />}
          </button>
        );
      })}
    </nav>
  );
}

function Werkzeugknopf({ b, passend }: { b: Befehl; passend: ReadonlySet<string> | null }) {
  const laufend = aktiv.value?.id === b.id;
  const gebaut = istGebaut(b);
  const taste = tasteFuer(b.id);
  return (
    <button
      class={`w-bk${laufend ? " an" : ""}${gebaut ? "" : " bald"}${passend && !passend.has(b.id) ? " gedaempft" : ""}${passend?.has(b.id) ? " passt" : ""}`}
      data-testid={`band-${b.id}`}
      data-befehl={b.id}
      title={`${b.name}${taste ? ` (${taste})` : ""} – ${b.beschreibung}${gebaut ? "" : tr(" · kommt bald")}`}
      aria-label={b.name}
      onPointerEnter={() => (ueber.value = b.id)}
      onPointerLeave={() => ueber.value === b.id && (ueber.value = null)}
      onClick={() => void nutzerStarten(b.id)}
    >
      <span class="w-bk-symbol">{b.symbol}</span>
      <span class="w-bk-name">{b.leistenName ?? b.name}</span>
    </button>
  );
}

function AuswahlGruppe() {
  return (
    <div class="w-bk-modi" role="toolbar" aria-label={tr("Auswahl-Modus")}>
      {MODI.map(([m, name, taste]) => (
        <button key={m} class={`w-modus${auswahlModus.value === m ? " an" : ""}`} data-testid={`modus-${m}`} onClick={() => (auswahlModus.value = m)} title={tr`${name} wählen (${taste})`}>
          {name} <span class="w-modus-taste">{taste}</span>
        </button>
      ))}
    </div>
  );
}

// Name und Beschreibung des laufenden (sonst überfahrenen) Werkzeugs; bei Ablehnung der Grund in Rot
function Hilfe() {
  const a = aktiv.value;
  const f = anforderung.value;
  const b = a ? befehl(a.id) : ueber.value ? befehl(ueber.value) : undefined;
  return (
    <div class="w-hilfe" data-testid="band-hilfe">
      {b ? (
        <>
          <span class="w-hilfe-name">{b.name}</span>
          <span class="w-hilfe-text">{b.beschreibung}</span>
          {a && f?.abgelehnt && <span class="w-hilfe-fehler">✕ {f.abgelehnt.grund}</span>}
        </>
      ) : (
        <span class="w-hilfe-text leise">{tr("Ein Werkzeug überfahren zeigt hier, was es tut.")}</span>
      )}
    </div>
  );
}

export function Band() {
  const r = REITER.find((x) => x.id === reiterAktiv.value) ?? REITER[0];
  const passend = usePassend();
  const gruppen = reiterInhalt(r, alleBefehle(), anordnungAktiv.value);
  return (
    <div class="w-band" role="tabpanel" data-testid="band" data-reiter={r.id}>
      {gruppen.map((g) => (
        <div key={g.name} class="w-bk-gruppe" data-testid={`band-gruppe-${g.name}`}>
          {g.auswahl ? <AuswahlGruppe /> : <div class="w-bk-reihe">{g.befehle.map((b) => <Werkzeugknopf key={b.id} b={b} passend={passend} />)}</div>}
          <span class="w-bk-gruppenname">{g.name}</span>
        </div>
      ))}
      <span class="w-band-platz" />
      <Hilfe />
    </div>
  );
}
