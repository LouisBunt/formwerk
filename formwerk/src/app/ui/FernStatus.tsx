// Fernsteuerung in der Statusleiste und im Status-Chip der Werkbank (eigene Datei, damit beide sie ohne Kreis laden).
import { useEffect, useState } from "preact/hooks";
import { befehl } from "../../befehle/register.ts";
import { fernBelegt, fernClients, fernOffen } from "../../fern/verteiler.ts";
import { Aufnahmekennzeichen } from "./RezeptRegal.tsx";
import { tr } from "../../sprache/sprache.ts";

// Fernsteuerung in der Statusleiste (docs/fernsteuerung.md#andocken-im-offenen-fenster): welche Terminal-/MCP-Clients
// verbunden sind, was einer gerade ändert (fernBelegt – auch projekt.oeffnen, export.datei, verlauf.* …) und
// wie lange ein offener Fernbefehl noch auf seinen Client wartet. Nur Anzeige, nichts gesperrt.
export function FernStatus() {
  const clients = fernClients.value;
  const belegt = fernBelegt.value;
  const offen = fernOffen.value;
  const [, ticken] = useState(0);
  useEffect(() => {
    if (!offen) return;
    const uhr = setInterval(() => ticken((n) => n + 1), 1000); // Restfrist zählt sichtbar herunter
    return () => clearInterval(uhr);
  }, [offen]);
  if (clients.length === 0 && !belegt && !offen) return <Aufnahmekennzeichen ort="leiste" />;
  const namen = [...new Set(clients.map((c) => c.name))];
  const verbunden = namen.length === 0 ? "" : namen.length === 1 ? tr`${namen[0]} verbunden` : tr`${namen.length} Clients verbunden`;
  const text = belegt
    ? `${belegt.client}: ${belegt.methode} …`
    : offen
      ? tr`${offen.client}: ${befehl(offen.befehl)?.name ?? offen.befehl} wartet · noch ${Math.max(0, Math.ceil((offen.bis - Date.now()) / 1000))} s`
      : verbunden;
  const titel = [namen.length ? tr`Verbunden: ${namen.join(", ")}` : "", belegt ? tr`Ändert gerade: ${belegt.methode}` : "", tr("Esc bricht einen ferngesteuerten Befehl ab")].filter(Boolean).join("\n");
  return (
    <>
      <span class={`s-fern${belegt || offen ? " belegt" : ""}`} data-testid="fern-status" title={titel}>
        ⌁ {text}
      </span>
      <Aufnahmekennzeichen ort="leiste" />
    </>
  );
}
