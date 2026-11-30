// Panel „Messen“ (1.1): oben der zuletzt gemessene Wert (Messen, Taste M – auch per Fern), darunter alle gemerkten Maße
// des Projekts mit ihrem Wert jetzt (live aus der Kern-Info wie die Etiketten in der Ansicht, KoerperMasse.tsx). Frei
// anordnbar wie jedes Panel (panels.ts, Standard rechts unter den Eigenschaften); ohne Messwert und ohne Maß belegt es
// keinen Platz (Panels.tsx `da`). Klick auf ein Maß wählt es, „Ändern“ öffnet ein änderbares Maß (messen.mass {id}),
// ⚠ nennt einen verlorenen Bezug (Punktmaß, werkzeuge/punktanker.ts) bzw. ein nicht mehr messbares Maß. Ein Messwert per
// Fern nennt den Client, der gemessen hat („· Claude“, „· Codex“, „· Terminal“), wie die Befehlsleiste.

import { useEffect, useState } from "preact/hooks";
import { aktiv, starten } from "../../befehle/rahmen.ts";
import type { SzObjekt } from "../../szene/szene.ts";
import { KOERPERMASS_ID, massMessen, massName, massText } from "../../werkzeuge/koerpermass.ts";
import { letzterMesswert } from "../../werkzeuge/messen.ts";
import { infoLeser, infosHalten } from "../infos.ts";
import { zustand } from "../zustand.ts";
import { objektWaehlen } from "./Seiten.tsx";
import { objektSymbol } from "./symbole.ts";
import { tr } from "../../sprache/sprache.ts";

type MassObjekt = Extract<SzObjekt, { art: "mass" }>;
export const masseVon = (objekte: ReadonlyMap<string, SzObjekt>): MassObjekt[] => [...objekte.values()].filter((o): o is MassObjekt => o.art === "mass");
// Hat das Panel etwas zu zeigen? (Panels.tsx: sonst kein Platz im Dock)
export const messenDa = (): boolean => !!letzterMesswert.value || masseVon(zustand.value.szene.objekte).length > 0;

export function MessenPanel() {
  const [, neu] = useState(0);
  // die Infos aller gemessenen Körper zugleich halten (infos.ts infoLeser) – zwei große Körper
  // verdrängten sich sonst im Speicher gegenseitig, und das Panel fragte sie ohne Ende neu
  const [halter] = useState(() => ({}));
  useEffect(() => () => infosHalten(halter, []), []);
  const info = infoLeser(halter, () => neu((n) => n + 1));
  const z = zustand.value;
  const wert = letzterMesswert.value;
  const masse = masseVon(z.szene.objekte);
  const fern = aktiv.value?.quelle === "fern";
  if (!wert && !masse.length) return null;
  return (
    <section class="messen-panel" data-testid="messen-panel">
      {wert && (
        <div class="mp-wert" data-testid="messen-wert">
          <span class="mp-titel">{tr("ZULETZT GEMESSEN")}{wert.quelle === "fern" ? ` · ${wert.client ?? tr("ferngesteuert")}` : ""}</span>
          <span class="mp-text">{wert.text}</span>
          <button type="button" class="e-weg" title={tr("Messwert ausblenden")} aria-label={tr("Messwert ausblenden")} data-testid="messen-wert-weg" onClick={() => (letzterMesswert.value = null)}>
            ×
          </button>
        </div>
      )}
      {masse.length > 0 && (
        <>
          <div class="sb-titel">
            {tr("MASSE")} <span class="zahl">{masse.length}</span>
          </div>
          <ul class="mp-liste">
            {masse.map((m) => {
              const jetzt = massMessen(z.szene.objekte, m, (o) => info(o.handle) ?? null);
              const text = jetzt === "warten" ? "…" : jetzt ? massText(jetzt.massArt, jetzt.wert) : tr("nicht messbar");
              const warn = jetzt === null ? tr("Die Teile passen nicht mehr (z. B. nicht mehr parallel) oder der Körper ist ausgeblendet") : jetzt !== "warten" && jetzt.verloren ? jetzt.grund : undefined;
              const aenderbar = jetzt && jetzt !== "warten" && jetzt.aenderbar && !fern;
              return (
                <li
                  key={m.id}
                  class={`o-zeile mp-zeile${z.auswahl.objekte.includes(m.id) ? " gewaehlt" : ""}${warn ? " warn" : ""}`}
                  data-testid={`messen-mass-${m.id}`}
                  title={warn ?? (jetzt && jetzt !== "warten" ? `${massName(jetzt.massArt)} ${text}${jetzt.aenderbar ? "" : ` – ${jetzt.grund ?? tr("nur Anzeige")}`}` : m.name)}
                  onClick={(e) => objektWaehlen(z, m.id, e, fern)}
                >
                  <span class="o-icon">{objektSymbol(m).zeichen}</span>
                  <span class="o-name">{m.name}</span>
                  {warn && (
                    <span class="mp-warn" data-testid={`messen-warn-${m.id}`} aria-label={warn}>
                      ⚠
                    </span>
                  )}
                  <span class="mp-zahl">{text}</span>
                  {aenderbar && (
                    <button type="button" class="e-klein" title={tr("Maß ändern (der Körper folgt)")} data-testid={`messen-aendern-${m.id}`} onClick={(e) => (e.stopPropagation(), void starten(KOERPERMASS_ID, { parameter: { id: m.id } }))}>
                      {tr("Ändern")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
