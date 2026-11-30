// Leistungs-HUD (F3): Bildrate, Bildzeit, Zeichenaufrufe, Dreiecke, Kern-Zeiten. Liest 4× je Sekunde.

import { useEffect, useState } from "preact/hooks";
import { leistung, type Leistungsdaten } from "../../diagnose/leistung.ts";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { gebiet, tr } from "../../sprache/sprache.ts";

const z = (v: number, s = 1) => v.toLocaleString(gebiet(), { minimumFractionDigits: s, maximumFractionDigits: s });

export function LeistungsHud() {
  const an = einstellungen.value.leistungsHud;
  const [d, setD] = useState<Leistungsdaten | null>(null);
  useEffect(() => {
    if (!an) return;
    setD(leistung());
    const id = setInterval(() => setD(leistung()), 250);
    return () => clearInterval(id);
  }, [an]);
  if (!an || !d) return null;
  const knapp = d.bildMs.p95 > 16;
  return (
    <div class="hud leistungs-hud" data-testid="leistungs-hud">
      <div class={knapp ? "warn" : ""}>
        <b>{z(d.fps, 0)}</b> {tr("fps · Bild")} {z(d.bildMs.median)} / p95 {z(d.bildMs.p95)} ms
      </div>
      <div>
        {d.zeichenaufrufe} {tr("Aufrufe ·")} {d.dreiecke.toLocaleString(gebiet())} {tr("Dreiecke")}
      </div>
      <div>
        {tr("Kern")} {d.kern.letzte ? `${d.kern.letzte.art} ${z(d.kern.letzte.ms, 0)} ms` : "–"} · p95 {z(d.kern.p95, 0)} ms
      </div>
      {d.speicherMb !== null && <div>{tr("JS-Speicher")} {z(d.speicherMb, 0)} MB</div>}
    </div>
  );
}
