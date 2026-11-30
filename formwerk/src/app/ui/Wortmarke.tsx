// Wortmarke: Schwarz & Lavendel zeigt das Logo-Bild plus den Schriftzug „FORMWERK“ als fertiges Vektorbild
// (scripts/wortmarke-svg.py, aus einer frei lizenzierten Schrift – die Schriftdatei wird nicht mitgeliefert);
// die übrigen Farbwelten zeigen wie bisher „◆ FORMWERK“. Titelleiste, Startfenster und „Über“ nutzen dieselbe Komponente.
import { weltVon } from "../../stil/farbwelten.ts";
import logo from "../../stil/bild/formwerk-logo.png";
import schriftzug from "../../stil/bild/wortmarke.svg";
import { thema } from "../../zustand/einstellungen.ts";
import { tr } from "../../sprache/sprache.ts";

export function Wortmarke({ gross = false, klasse = "marke" }: { gross?: boolean; klasse?: string }) {
  const art = weltVon(thema.value).wortmarke;
  if (art === "raute")
    return (
      <span class={`${klasse} wortmarke raute-marke${gross ? " gross" : ""}`} data-testid="wortmarke" data-art="raute">
        <span class="raute">◆</span> {tr("FORMWERK")}
      </span>
    );
  return (
    <span class={`${klasse} wortmarke graffiti${gross ? " gross" : ""}`} data-testid="wortmarke" data-art="graffiti">
      <img class="wm-logo" src={logo} alt="" width={gross ? 48 : 22} height={gross ? 48 : 22} />
      <img class="wm-schrift" src={schriftzug} alt="FORMWERK" />
    </span>
  );
}
