// Erstwahl (docs/plugins.md#erstwahl): beim ersten Start – und wenn ein Update ein neues mitgeliefertes
// Plugin bringt – eine Häkchenliste der mitgelieferten Plugins. Vorgabe: was an ist. Enter und Esc übernehmen; später
// änderbar unter Einstellungen → Plugins (plugins/regal.ts erstwahlUebernehmen).

import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { erstwahl } from "../../plugins/erstwahl-zustand.ts";
import { erstwahlUebernehmen } from "../../plugins/regal.ts";
import { tr } from "../../sprache/sprache.ts";
import { trPlugin } from "../../sprache/plugins.ts";

export function ErstwahlFenster() {
  const e = erstwahl.value;
  const [an, setAn] = useState<ReadonlySet<string> | null>(null);
  const knopf = useRef<HTMLButtonElement>(null);
  const gewaehlt = an ?? new Set((e?.liste ?? []).filter((x) => x.aktiv).map((x) => x.id));
  useLayoutEffect(() => {
    if (!e) return;
    setAn(null);
    knopf.current?.focus();
    // Esc und Enter übernehmen (Enter auf einem Häkchen auch); die Leertaste schaltet das Häkchen mit dem Fokus
    const taste = (k: KeyboardEvent) => {
      if (k.key !== "Escape" && k.key !== "Enter") return;
      if (k.key === "Enter" && document.activeElement === knopf.current) return; // der Knopf selbst
      k.preventDefault();
      k.stopPropagation();
      knopf.current?.click();
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [e]);
  if (!e) return null;
  const umschalten = (id: string, ja: boolean) => {
    const neu = new Set(gewaehlt);
    if (ja) neu.add(id);
    else neu.delete(id);
    setAn(neu);
  };
  return (
    <div class="rahmen-hinter oben">
      <div class="rahmen-dialog erstwahl" role="dialog" aria-modal="true" aria-label={tr("Mitgelieferte Plugins")} data-testid="erstwahl">
        <h3>{tr("Mitgelieferte Plugins")}</h3>
        <p>{tr("Welche sollen an sein? Was aus ist, fehlt in Suche und Band; Teile, die es schon gebaut hat, bleiben, sind aber nur lesbar. Später änderbar unter Einstellungen → Plugins.")}</p>
        <ul class="ew-liste">
          {e.liste.map((x) => (
            <li key={x.id}>
              <label>
                <input type="checkbox" data-testid={`erstwahl-${x.id}`} checked={gewaehlt.has(x.id)} onChange={(k) => umschalten(x.id, (k.currentTarget as HTMLInputElement).checked)} />
                <span class="ew-name">{trPlugin(x.name)}</span>
                {x.beschreibung && <span class="ew-hilfe">{trPlugin(x.beschreibung)}</span>}
              </label>
            </li>
          ))}
        </ul>
        <div class="d-knoepfe">
          <button type="button" class="primaer" ref={knopf} data-testid="erstwahl-uebernehmen" onClick={() => void erstwahlUebernehmen(gewaehlt)}>
            {tr("Übernehmen")}
          </button>
        </div>
      </div>
    </div>
  );
}
