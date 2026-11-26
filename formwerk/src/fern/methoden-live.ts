// Fern-Methoden des Live-Modus: live.lesen/setzen/auftrag/freigeben und die Übergabe aus der unsichtbaren
// Instanz. DOM-frei; die Anzeige (Zeiger, Leiste) hängt an liveBuehne (fern/live.ts, app/live/).
import { liveAuftragSetzen, liveFreigabeBitten, liveKonfigSetzen, liveLesen, liveUebergabeBitten, liveUebergabeGewaehlt, ZEITEN } from "./live.ts";
import { clientAnzeige, FernFehler, methodeAnmelden } from "./verteiler.ts";

let angemeldet = false;
export function methodenLiveAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  methodeAnmelden("live.lesen", () => liveLesen());
  // Nur auf Wunsch des Nutzers; seine Wahl in der Leiste gewinnt (ignoriert nennt, was nicht geändert wurde)
  methodeAnmelden("live.setzen", (p) => {
    const { ignoriert } = liveKonfigSetzen({ ...(p.tempo !== undefined && { tempo: p.tempo }), ...(p.zeiger !== undefined && { zeiger: p.zeiger }), ...(p.kameraFolgen !== undefined && { kameraFolgen: p.kameraFolgen }) }, "fern");
    return { ...liveLesen(), ...(ignoriert.length && { ignoriert }) };
  });
  methodeAnmelden("live.auftrag", (p) => {
    liveAuftragSetzen({ ...(p.titel !== undefined && { titel: p.titel }), ...(p.fertig && { fertig: true as const }) });
    return liveLesen();
  });
  // Nach einem Stopp: Formwerk fragt den Nutzer selbst (Leiste „Claude möchte weitermachen – erlauben?“, 1.0) und wartet auf
  // seine Antwort, höchstens bis kurz vor der Frist des Aufrufs. Nein oder keine Antwort: weiter `gestoppt`.
  methodeAnmelden("live.freigeben", async (_p, kx) => {
    const frist = Math.max(1000, (kx.zeitlimitMs > 0 ? kx.zeitlimitMs : ZEITEN.freigabeMs) - 2000);
    const r = await liveFreigabeBitten(clientAnzeige(kx.client.name), kx.signal, frist);
    if (r === "nein") throw new FernFehler("gestoppt", "Der Nutzer hat Nein gesagt – Claude bleibt gestoppt; frag ihn, was er stattdessen möchte", { hinweis: "Nicht weitermachen; im Chat nachfragen" });
    if (r === "frist") throw new FernFehler("gestoppt", "Der Nutzer hat in der Leiste nicht geantwortet – Claude bleibt gestoppt", { hinweis: "Im Chat fragen; später erneut formwerk_live {freigeben: true} oder der Nutzer drückt „Claude darf weiter“" });
    return liveLesen();
  });
  methodeAnmelden("live.uebergabe", async (p, kx) => {
    if (p.wahl) return liveUebergabeGewaehlt(p.wahl, { name: p.name, pfad: p.pfad });
    const frist = p.fristS !== undefined ? p.fristS * 1000 : ZEITEN.uebergabeMs;
    return liveUebergabeBitten({ name: p.name, pfad: p.pfad }, kx.signal, frist);
  });
}
